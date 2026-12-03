"""All TCL Portal routes under ``/api/portal``. Every route needs a signed-in admin."""

from fastapi import APIRouter, Depends

from . import api_billing, api_core, api_customers, api_network, api_reports, api_service
from .security import rate_limit

portal_router = APIRouter(prefix="/portal", tags=["portal"], dependencies=[Depends(rate_limit)])
for module in (api_core, api_customers, api_billing, api_service, api_network, api_reports):
    portal_router.include_router(module.router)
