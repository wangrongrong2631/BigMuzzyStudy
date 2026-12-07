package study.bigmuzzy.mobile;

import android.content.res.AssetFileDescriptor;
import android.content.res.AssetManager;
import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class LocalContent implements AutoCloseable {
    static final int PORT = 38765;
    static final String HOST = "127.0.0.1:" + PORT;
    static final String ORIGIN = "http://" + HOST;
    static final String POLICY = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; "
        + "worker-src 'self' blob:; connect-src 'self'; media-src 'self' blob:; "
        + "img-src 'self' data:; object-src 'none'; frame-ancestors 'none'";
    private static final Pattern RANGE = Pattern.compile("bytes=(\\d*)-(\\d*)");
    private final AssetManager assets;
    private final ServerSocket listener;
    private final ExecutorService workers = Executors.newFixedThreadPool(12);

    LocalContent(AssetManager assets) throws IOException {
        this.assets = assets;
        listener = new ServerSocket(PORT, 32, InetAddress.getByName("127.0.0.1"));
        new Thread(this::accept, "Offline course").start();
    }

    private void accept() {
        while (!listener.isClosed()) {
            try {
                Socket socket = listener.accept();
                workers.execute(() -> serve(socket));
            } catch (IOException | java.util.concurrent.RejectedExecutionException ignored) {
                break;
            }
        }
    }

    @Override public void close() {
        try { listener.close(); } catch (IOException ignored) { }
        workers.shutdownNow();
    }

    private static String line(InputStream input) throws IOException {
        ByteArrayOutputStream result = new ByteArrayOutputStream();
        while (result.size() < 8192) {
            int value = input.read();
            if (value < 0) throw new IOException("End of headers");
            if (value == '\n') return result.toString("US-ASCII").trim();
            result.write(value);
        }
        throw new IOException("Header too long");
    }

    private static String mime(String path) {
        String extension = path.substring(path.lastIndexOf('.') + 1);
        switch (extension) {
            case "html": return "text/html; charset=utf-8";
            case "js": case "mjs": return "text/javascript; charset=utf-8";
            case "json": return "application/json";
            case "css": return "text/css; charset=utf-8";
            case "webp": return "image/webp";
            case "jpg": return "image/jpeg";
            case "png": return "image/png";
            case "mp4": return "video/mp4";
            case "mp3": return "audio/mpeg";
            case "wav": return "audio/wav";
            case "wasm": return "application/wasm";
            default: return "application/octet-stream";
        }
    }

    private static void header(OutputStream output, String status, String type, long size, String extra) throws IOException {
        String value = "HTTP/1.1 " + status + "\r\nContent-Length: " + size + "\r\nContent-Type: " + type
            + "\r\nConnection: close\r\nAccept-Ranges: bytes\r\nContent-Security-Policy: " + POLICY
            + "\r\nPermissions-Policy: microphone=(self), camera=()\r\nX-Content-Type-Options: nosniff\r\n"
            + "Cross-Origin-Opener-Policy: same-origin\r\nCross-Origin-Embedder-Policy: require-corp\r\n" + extra + "\r\n";
        output.write(value.getBytes(StandardCharsets.US_ASCII));
        output.flush();
    }

    private void serve(Socket socket) {
        try (Socket client = socket) {
            client.setSoTimeout(10000);
            InputStream input = new BufferedInputStream(client.getInputStream());
            OutputStream output = new BufferedOutputStream(client.getOutputStream());
            String[] request = line(input).split(" ");
            Map<String, String> headers = new HashMap<>();
            for (int i = 0; i < 50; i++) {
                String value = line(input);
                if (value.isEmpty()) break;
                int colon = value.indexOf(':');
                if (colon > 0) headers.put(value.substring(0, colon).toLowerCase(Locale.ROOT), value.substring(colon + 1).trim());
            }
            if (request.length != 3 || !("GET".equals(request[0]) || "HEAD".equals(request[0]))
                || !HOST.equals(headers.get("host"))) {
                header(output, "403 Forbidden", "text/plain", 0, "");
                return;
            }
            String path = request[1].split("\\?", 2)[0];
            if (path.equals("/")) path = "/index.html";
            if (!path.matches("/[A-Za-z0-9/_.-]+") || path.contains("..")) {
                header(output, "404 Not Found", "text/plain", 0, "");
                return;
            }
            String bundledPath = path.startsWith("/dictation/") ? "/assets" + path : path;
            try (AssetFileDescriptor file = assets.openFd("course" + bundledPath);
                 InputStream content = file.createInputStream()) {
                long size = file.getLength();
                long first = 0, end = size - 1;
                String range = headers.get("range");
                if (range != null) {
                    Matcher match = RANGE.matcher(range);
                    if (!match.matches() || (match.group(1).isEmpty() && match.group(2).isEmpty())) {
                        header(output, "416 Range Not Satisfiable", "text/plain", 0, "Content-Range: bytes */" + size + "\r\n");
                        return;
                    }
                    if (match.group(1).isEmpty()) first = Math.max(0, size - Long.parseLong(match.group(2)));
                    else {
                        first = Long.parseLong(match.group(1));
                        if (!match.group(2).isEmpty()) end = Math.min(end, Long.parseLong(match.group(2)));
                    }
                }
                if (first > end && (range != null || size != 0)) {
                    header(output, "416 Range Not Satisfiable", "text/plain", 0, "Content-Range: bytes */" + size + "\r\n");
                    return;
                }
                long remaining = end - first + 1;
                header(output, range == null ? "200 OK" : "206 Partial Content", mime(path), remaining,
                    range == null ? "" : "Content-Range: bytes " + first + "-" + end + "/" + size + "\r\n");
                if ("HEAD".equals(request[0])) return;
                for (long skipped = 0; skipped < first; ) {
                    long advance = content.skip(first - skipped);
                    if (advance == 0) return;
                    skipped += advance;
                }
                byte[] block = new byte[128 * 1024];
                while (remaining > 0) {
                    int read = content.read(block, 0, (int)Math.min(block.length, remaining));
                    if (read < 0) break;
                    output.write(block, 0, read);
                    remaining -= read;
                }
                output.flush();
            } catch (FileNotFoundException missing) {
                header(output, "404 Not Found", "text/plain", 0, "");
            }
        } catch (IOException | NumberFormatException ignored) { }
    }
}
