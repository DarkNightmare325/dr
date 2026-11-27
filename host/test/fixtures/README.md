# TLS test fixtures only

`host-test-cert.pem` and `host-test-key.pem` are a self-signed certificate and its intentionally public test-only private key for `localhost` / `127.0.0.1`.

This key is intentionally public and MUST NOT be used by the application, any clinic installation, or any deployment. It exists only so automated tests can exercise the pinned HTTPS handshake on non-Windows CI runners. Production POC certificates are generated locally on Windows and protected with DPAPI LocalMachine.
