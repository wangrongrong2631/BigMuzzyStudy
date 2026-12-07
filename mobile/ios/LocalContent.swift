import Foundation
import Network

final class LocalContent {
    static let port: UInt16 = 38765
    static let host = "127.0.0.1"
    static let base = URL(string: "http://\(host):\(port)/")!
    private static let policy = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; media-src 'self' blob:; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'"
    private let listener: NWListener
    private let queue = DispatchQueue(label: "study.bigmuzzy.course-files")
    private let directory: URL

    init(directory: URL) throws {
        self.directory = directory
        let options = NWParameters.tcp
        options.allowLocalEndpointReuse = true
        options.requiredLocalEndpoint = .hostPort(host: NWEndpoint.Host(Self.host), port: NWEndpoint.Port(rawValue: Self.port)!)
        listener = try NWListener(using: options)
    }

    func start(_ completion: @escaping (Result<Void, Error>) -> Void) {
        listener.stateUpdateHandler = { state in
            switch state {
            case .ready: DispatchQueue.main.async { completion(.success(())) }
            case .failed(let error): DispatchQueue.main.async { completion(.failure(error)) }
            default: break
            }
        }
        listener.newConnectionHandler = { [weak self] connection in
            guard let self else { connection.cancel(); return }
            connection.start(queue: self.queue)
            self.readHeader(connection, Data())
        }
        listener.start(queue: queue)
    }

    deinit { listener.cancel() }

    private func readHeader(_ connection: NWConnection, _ partial: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 4096) { [weak self] bytes, _, end, error in
            guard let self, error == nil else { connection.cancel(); return }
            var request = partial
            if let bytes { request.append(bytes) }
            if let delimiter = request.range(of: Data("\r\n\r\n".utf8)) {
                self.respond(connection, Data(request[..<delimiter.lowerBound]))
            } else if request.count < 16384 && !end {
                self.readHeader(connection, request)
            } else { connection.cancel() }
        }
    }

    private func respond(_ connection: NWConnection, _ data: Data) {
        var lines = String(decoding: data, as: UTF8.self).components(separatedBy: "\r\n")
        let startLine = lines.removeFirst().split(separator: " ")
        var headers: [String: String] = [:]
        for line in lines {
            guard let colon = line.firstIndex(of: ":") else { continue }
            headers[String(line[..<colon]).lowercased()] = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
        }
        guard startLine.count == 3, startLine[0] == "GET" || startLine[0] == "HEAD",
              headers["host"] == "\(Self.host):\(Self.port)" else {
            sendHeader(connection, status: "403 Forbidden"); return
        }
        let raw = startLine[1].split(separator: "?", maxSplits: 1).first.map(String.init) ?? "/"
        let path = raw == "/" ? "/index.html" : raw
        guard path.range(of: "^/[A-Za-z0-9/_.-]+$", options: .regularExpression) != nil, !path.contains("..") else {
            sendHeader(connection, status: "404 Not Found"); return
        }
        let bundledPath = path.hasPrefix("/dictation/") ? "/assets" + path : path
        let file = directory.appendingPathComponent(String(bundledPath.dropFirst()))
        guard let values = try? file.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]),
              values.isRegularFile == true, let size = values.fileSize else {
            sendHeader(connection, status: "404 Not Found"); return
        }
        let requested = headers["range"]
        var start = 0
        var end = size - 1
        if let requested {
            guard let range = Self.range(requested, size) else {
                sendHeader(connection, status: "416 Range Not Satisfiable", extra: "Content-Range: bytes */\(size)\r\n")
                return
            }
            (start, end) = range
        }
        let length = end - start + 1
        let extra = requested == nil ? "" : "Content-Range: bytes \(start)-\(end)/\(size)\r\n"
        let status = requested == nil ? "200 OK" : "206 Partial Content"
        guard startLine[0] == "GET", length > 0 else {
            sendHeader(connection, status: status, type: Self.mime(file.pathExtension), length: length, extra: extra)
            return
        }
        guard let handle = try? FileHandle(forReadingFrom: file) else {
            sendHeader(connection, status: "404 Not Found"); return
        }
        do { try handle.seek(toOffset: UInt64(start)) }
        catch { try? handle.close(); sendHeader(connection, status: "500 Read Error"); return }
        sendHeader(connection, status: status, type: Self.mime(file.pathExtension), length: length, extra: extra) { [weak self] in
            guard let self else { try? handle.close(); connection.cancel(); return }
            self.stream(connection, handle, length)
        }
    }

    private static func range(_ raw: String, _ length: Int) -> (Int, Int)? {
        guard raw.hasPrefix("bytes="), length > 0 else { return nil }
        let parts = raw.dropFirst(6).split(separator: "-", omittingEmptySubsequences: false)
        guard parts.count == 2 else { return nil }
        if parts[0].isEmpty {
            if let suffix = Int(parts[1]), suffix > 0 { return (max(0, length - suffix), length - 1) }
            return nil
        }
        guard let start = Int(parts[0]), start >= 0, start < length else { return nil }
        if parts[1].isEmpty { return (start, length - 1) }
        guard let end = Int(parts[1]), end >= start else { return nil }
        return (start, min(end, length - 1))
    }

    private static func mime(_ ext: String) -> String {
        switch ext {
        case "html": return "text/html; charset=utf-8"
        case "js", "mjs": return "text/javascript; charset=utf-8"
        case "json": return "application/json"
        case "css": return "text/css; charset=utf-8"
        case "jpg": return "image/jpeg"
        case "webp": return "image/webp"
        case "png": return "image/png"
        case "mp4": return "video/mp4"
        case "mp3": return "audio/mpeg"
        case "wav": return "audio/wav"
        case "wasm": return "application/wasm"
        default: return "application/octet-stream"
        }
    }

    private func sendHeader(_ connection: NWConnection, status: String, type: String = "text/plain",
                            length: Int = 0, extra: String = "", next: (() -> Void)? = nil) {
        let header = "HTTP/1.1 \(status)\r\nContent-Length: \(length)\r\nContent-Type: \(type)\r\n"
            + "Accept-Ranges: bytes\r\nConnection: close\r\nX-Content-Type-Options: nosniff\r\n"
            + "Content-Security-Policy: \(Self.policy)\r\nPermissions-Policy: microphone=(self), camera=()\r\n"
            + "Cross-Origin-Opener-Policy: same-origin\r\nCross-Origin-Embedder-Policy: require-corp\r\n"
            + extra + "\r\n"
        connection.send(content: Data(header.utf8), completion: .contentProcessed { error in
            if error == nil, let next { next() } else { connection.cancel() }
        })
    }

    private func stream(_ connection: NWConnection, _ handle: FileHandle, _ left: Int) {
        guard left > 0, let data = try? handle.read(upToCount: min(left, 128 * 1024)), !data.isEmpty else {
            try? handle.close()
            connection.cancel()
            return
        }
        connection.send(content: data, completion: .contentProcessed { [weak self] error in
            if let self, error == nil { self.stream(connection, handle, left - data.count) }
            else { try? handle.close(); connection.cancel() }
        })
    }
}
