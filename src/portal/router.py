"""All TCL Portal routes under ``/api/portal``. Every route needs a signed-in admin."""

import logging
from typing import Callable

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute

from . import api_billing, api_core, api_customers, api_network, api_reports, api_service
from .security import rate_limit

logger = logging.getLogger("tcl_portal")


class PortalRoute(APIRoute):
    """Turn an unexpected server error into a JSON 500 inside the app.

    Starlette answers an unhandled exception outside the CORS middleware, so
    the browser only sees a blocked request ("Cannot reach the TCL server").
    Answering here keeps the CORS headers and shows a real message; the full
    traceback goes to the server log.
    """

    def get_route_handler(self) -> Callable:
        handler = super().get_route_handler()

        async def route_handler(request: Request) -> Response:
            try:
                return await handler(request)
            except (HTTPException, RequestValidationError):
                raise
            except Exception as error:  # noqa: BLE001
                logger.exception("TCL Portal error on %s %s", request.method, request.url.path)
                return JSONResponse(
                    status_code=500,
                    content={"detail": f"The TCL server hit an error ({type(error).__name__}). "
                                       "Try again in a moment."},
                )

        return route_handler


portal_router = APIRouter(prefix="/portal", tags=["portal"], dependencies=[Depends(rate_limit)],
                          route_class=PortalRoute)
for module in (api_core, api_customers, api_billing, api_service, api_network, api_reports):
    for route in module.router.routes:
        if isinstance(route, APIRoute):
            portal_router.add_api_route(
                route.path, route.endpoint, methods=list(route.methods), name=route.name,
                response_model=route.response_model, status_code=route.status_code,
                dependencies=route.dependencies, summary=route.summary,
                response_class=route.response_class,
            )
