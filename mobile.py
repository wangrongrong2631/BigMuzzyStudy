"""Serve the practice page on the current private Wi-Fi network."""
from base64 import b64encode
from fcntl import flock, LOCK_EX
from hashlib import sha256
from http.server import ThreadingHTTPServer
from ipaddress import IPv4Address, IPv4Interface, ip_network
import os
from pathlib import Path
import plistlib
import re
from secrets import token_hex, token_urlsafe
import ssl
from subprocess import check_output, run, SubprocessError, DEVNULL
from tempfile import TemporaryDirectory
from uuid import NAMESPACE_URL, uuid5

from server import Handler, PROJECT

MOBILE_PORT = 8766
PRIVATE = PROJECT / "engine" / "mobile"
PUBLIC_CERT = PROJECT / "Big-Muzzy-家庭证书.cer"
APPLE_PROFILE = PROJECT / "Big-Muzzy-iPhone配置.mobileconfig"
PASSWORD_FILE = PRIVATE / "手机访问密码.txt"
WIFI_RANGES = tuple(ip_network(item) for item in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"))


class MobileHandler(Handler):
    timeout = 20


def local_network():
    hardware = check_output(["/usr/sbin/networksetup", "-listallhardwareports"], text=True)
    device = next(
        (line.split(": ", 1)[1] for block in hardware.split("\n\n")
         if block.startswith(("Hardware Port: Wi-Fi", "Hardware Port: AirPort"))
         for line in block.splitlines() if line.startswith("Device: ")),
        None,
    )
    if device is None:
        raise ValueError("找不到 Mac 的 Wi‑Fi 接口。")
    details = check_output(["/sbin/ifconfig", device], text=True)
    match = re.search(r"^\s*inet (\S+) netmask (0x[0-9a-fA-F]+)", details, re.MULTILINE)
    if match is None:
        raise ValueError("Mac 的 Wi‑Fi 没有 IPv4 地址。")
    address, mask = match.groups()
    interface = IPv4Interface(f"{address}/{IPv4Address(int(mask, 16))}")
    private_range = next((network for network in WIFI_RANGES if interface.ip in network), None)
    if private_range is None or not interface.network.subnet_of(private_range):
        raise ValueError("手机练习需要连接到使用私有地址的 Wi‑Fi。")
    return interface


def openssl(*args, **kwargs):
    return run(["/usr/bin/openssl", *args], check=True, **kwargs)


def write_apple_profile(work):
    certificate = PUBLIC_CERT.read_bytes()
    tag = "local.big-muzzy.home-practice"
    identity = sha256(certificate).hexdigest()
    payload = {
        "PayloadType": "com.apple.security.root", "PayloadVersion": 1,
        "PayloadIdentifier": f"{tag}.certificate",
        "PayloadUUID": str(uuid5(NAMESPACE_URL, f"{tag}/certificate/{identity}")).upper(),
        "PayloadDisplayName": "Big Muzzy Home Practice",
        "PayloadCertificateFileName": PUBLIC_CERT.name, "PayloadContent": certificate,
    }
    profile = {
        "PayloadType": "Configuration", "PayloadVersion": 1, "PayloadIdentifier": tag,
        "PayloadUUID": str(uuid5(NAMESPACE_URL, f"{tag}/{identity}")).upper(),
        "PayloadDisplayName": "Big Muzzy 家庭练习",
        "PayloadDescription": "安装本机 Big Muzzy 家庭练习的 HTTPS 证书。",
        "PayloadContent": [payload],
    }
    data = plistlib.dumps(profile)
    if not APPLE_PROFILE.exists() or APPLE_PROFILE.read_bytes() != data:
        path = work / "profile.mobileconfig"
        path.write_bytes(data)
        path.replace(APPLE_PROFILE)


def prepare_certificate(address: str):
    ca_key = PRIVATE / "root-key.pem"
    ca_cert = PRIVATE / "root.pem"
    server_key = PRIVATE / "server-key.pem"
    server_cert = PRIVATE / "server.pem"
    issued_to = PRIVATE / "issued-to"
    with TemporaryDirectory(dir=PRIVATE) as temp:
        work = Path(temp)
        if not ca_cert.exists() or not ca_key.exists():
            root_config = work / "root.cnf"
            root_config.write_text(
                "[req]\ndistinguished_name=dn\nprompt=no\nx509_extensions=authority\n"
                "[dn]\nCN=Big Muzzy Home Practice\n"
                "[authority]\nbasicConstraints=critical,CA:TRUE,pathlen:0\n"
                "keyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\n"
            )
            openssl("req", "-x509", "-newkey", "rsa:3072", "-nodes", "-sha256", "-days", "3650",
                    "-config", str(root_config), "-keyout", str(work / "root-key.pem"),
                    "-out", str(work / "root.pem"), stdout=DEVNULL, stderr=DEVNULL)
            (work / "root-key.pem").replace(ca_key)
            (work / "root.pem").replace(ca_cert)
            issued_to.unlink(missing_ok=True)
        if not PUBLIC_CERT.exists() or not issued_to.exists():
            openssl("x509", "-in", str(ca_cert), "-outform", "DER", "-out", str(work / "certificate.cer"))
            (work / "certificate.cer").replace(PUBLIC_CERT)
        write_apple_profile(work)

        same_address = issued_to.exists() and issued_to.read_text().strip() == address
        valid = server_cert.exists() and run(
            ["/usr/bin/openssl", "x509", "-in", str(server_cert), "-checkend", "86400", "-noout"],
            stdout=DEVNULL, stderr=DEVNULL
        ).returncode == 0
        if not (same_address and valid and server_key.exists()):
            server_config = work / "server.cnf"
            server_config.write_text(
                "[req]\ndistinguished_name=dn\nprompt=no\n"
                "[dn]\nCN=Big Muzzy Home Practice\n"
                "[server]\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\n"
                f"extendedKeyUsage=serverAuth\nsubjectAltName=IP:{address}\n"
                "subjectKeyIdentifier=hash\nauthorityKeyIdentifier=keyid\n"
            )
            openssl("req", "-new", "-newkey", "rsa:2048", "-nodes", "-sha256", "-config", str(server_config),
                    "-keyout", str(work / "server-key.pem"), "-out", str(work / "server.csr"),
                    stdout=DEVNULL, stderr=DEVNULL)
            openssl("x509", "-req", "-in", str(work / "server.csr"), "-CA", str(ca_cert),
                    "-CAkey", str(ca_key), "-set_serial", "0x01" + token_hex(15), "-sha256", "-days", "180",
                    "-extfile", str(server_config), "-extensions", "server", "-out", str(work / "server.pem"),
                    stdout=DEVNULL, stderr=DEVNULL)
            (work / "server-key.pem").replace(server_key)
            (work / "server.pem").replace(server_cert)
            (work / "issued-to").write_text(address + "\n")
            (work / "issued-to").replace(issued_to)
    return server_cert, server_key


def serve():
    os.umask(0o077)
    interface = local_network()
    address = str(interface.ip)
    host = f"{address}:{MOBILE_PORT}"
    PRIVATE.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (PRIVATE / "setup.lock").open("a") as lock:
        flock(lock, LOCK_EX)
        if not PASSWORD_FILE.exists():
            PASSWORD_FILE.write_text(token_urlsafe(12) + "\n")
        password = PASSWORD_FILE.read_text().strip()
        cert, key = prepare_certificate(address)

    with ThreadingHTTPServer((address, MOBILE_PORT), MobileHandler) as server:
        server.allowed_hosts = {host}
        server.allowed_origins = {f"https://{host}"}
        server.client_network = interface.network
        server.auth_token = b64encode(f"muzzy:{password}".encode("ascii"))
        tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        tls.minimum_version = ssl.TLSVersion.TLSv1_2
        tls.load_cert_chain(cert, key)
        server.socket = tls.wrap_socket(server.socket, server_side=True, do_handshake_on_connect=False)
        print(f"手机练习已启动\n\n网址  https://{host}/\n账号  muzzy\n密码  {password}\n"
              f"首次使用请把对应文件传到手机上安装并信任。\niPhone：{APPLE_PROFILE.name}\nAndroid：{PUBLIC_CERT.name}\n"
              "手机和 Mac 请连接同一个 Wi‑Fi。保持 Mac 唤醒，关闭此终端可停止手机访问。", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    try:
        serve()
    except KeyboardInterrupt:
        pass
    except (OSError, ValueError, SubprocessError) as error:
        print(f"手机练习启动失败。请确认 Mac 已连上私人 Wi‑Fi，且手机入口只启动了一次。\n{error}", flush=True)
        raise SystemExit(1)
