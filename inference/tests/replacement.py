"""A second, independent HTTP implementation for the handover exercise.

No server-side business code or fixture dispatcher. Callers inject response bytes.
"""

from contextlib import contextmanager
from http import HTTPStatus
from threading import Thread
from time import sleep
from wsgiref.simple_server import WSGIRequestHandler, make_server


class Silent(WSGIRequestHandler):
    def log_message(self, *args):
        pass


@contextmanager
def gateway(reply, path="/v1/candidates", *, models=None):
    def application(environ, start_response):
        if environ["REQUEST_METHOD"] == "GET" and environ["PATH_INFO"] == "/v1/models":
            start_response(
                "200 OK" if models else "404 Not Found",
                [("Content-Type", "application/json")],
            )
            return [models or b"{}"]
        assert environ["REQUEST_METHOD"] == "POST"
        assert environ["PATH_INFO"] == path
        assert environ["CONTENT_TYPE"] == "application/json"
        request = environ["wsgi.input"].read(int(environ["CONTENT_LENGTH"]))
        status, body, delay = reply(request)
        sleep(delay)
        start_response(
            f"{status} {HTTPStatus(status).phrase}",
            [("Content-Type", "application/json")],
        )
        return [body]

    with make_server("127.0.0.1", 0, application, handler_class=Silent) as server:
        worker = Thread(
            target=server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True
        )
        worker.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}{path}"
        finally:
            server.shutdown()
            worker.join()
