import argparse
import socket

import uvicorn

from .api import create_app

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    bind = parser.add_mutually_exclusive_group(required=True)
    bind.add_argument("--port", type=int)
    bind.add_argument("--listener", type=int)
    parser.add_argument("--api-only", action="store_true")
    args = parser.parse_args()
    config = uvicorn.Config(
        create_app(static=not args.api_only),
        host="127.0.0.1",
        port=args.port or 0,
        access_log=False,
    )
    server = uvicorn.Server(config)
    if args.listener is not None:
        with socket.socket(fileno=args.listener) as listener:
            if listener.getsockname()[0] != "127.0.0.1":
                parser.error("only loopback listeners are supported")
            server.run(sockets=[listener])
    else:
        server.run()
