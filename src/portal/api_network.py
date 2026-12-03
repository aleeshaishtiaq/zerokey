"""Network operations (devices, alerts, IP pools) and resellers."""

import ipaddress

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import func, select

from .common import apply_patch, audit, get_or_404, money, page_body, paginate, plain, row_dict
from .models import (
    Alert, Area, ConnectionSession, Customer, Device, IpPool, Reseller, ResellerRecharge, utc_now,
)
from .schemas import (
    AlertIn, AlertPatch, DeviceIn, DevicePatch, IpPoolIn, RechargeIn, ResellerIn, ResellerPatch,
)
from .security import CurrentAdmin, Db, encrypt_secret, mask_secret, require

router = APIRouter()


def _exists(db, model, item_id, label):
    if item_id is not None and db.get(model, item_id) is None:
        raise HTTPException(status_code=422, detail=f"{label} was not found.")


def _device_row(device: Device, area: Area | None) -> dict:
    data = row_dict(device, exclude={"api_key_encrypted"})
    data["area"] = area.name if area else None
    data["api_key"] = mask_secret(bool(device.api_key_encrypted))
    return data


@router.get("/network/summary")
def network_summary(db: Db, admin: CurrentAdmin):
    by_status = dict(db.execute(select(Device.status, func.count(Device.id))
                                .group_by(Device.status)).all())
    by_severity = dict(db.execute(select(Alert.severity, func.count(Alert.id))
                                  .where(Alert.status != "resolved")
                                  .group_by(Alert.severity)).all())
    pools = db.scalars(select(IpPool))
    capacity = used = 0
    for pool in pools:
        capacity += max(ipaddress.IPv4Network(pool.network).num_addresses - 3, 0)
        used += pool.used
    return {
        "devices": by_status,
        "alerts": by_severity,
        "online_sessions": db.scalar(select(func.count(ConnectionSession.id)).where(
            ConnectionSession.status == "active")) or 0,
        "ip_capacity": capacity,
        "ip_used": used,
    }


@router.get("/devices")
def list_devices(db: Db, admin: CurrentAdmin, q: str | None = Query(default=None, max_length=80),
                 status: str | None = None, kind: str | None = None, area_id: int | None = None,
                 sort: str | None = None, page: int = Query(default=1, ge=1),
                 page_size: int = Query(default=20, ge=1, le=100)):
    query = select(Device, Area).outerjoin(Area, Device.area_id == Area.id)
    for column, value in ((Device.status, status), (Device.kind, kind), (Device.area_id, area_id)):
        if value not in (None, ""):
            query = query.where(column == value)
    rows, total = paginate(
        db, query, sort_columns={"id": Device.id, "name": Device.name, "status": Device.status,
                                 "kind": Device.kind, "cpu_pct": Device.cpu_pct,
                                 "last_seen_at": Device.last_seen_at},
        sort=sort, default_sort="name", page=page, page_size=page_size, search=q,
        search_columns=(Device.name, Device.ip_address, Device.mac_address, Device.model))
    return page_body([_device_row(*row) for row in rows], total, page, page_size)


def _device_values(db, values: dict, device_id: int | None = None) -> dict:
    _exists(db, Area, values.get("area_id"), "Area")
    if values.get("name"):
        query = select(Device.id).where(func.lower(Device.name) == values["name"].lower())
        if device_id:
            query = query.where(Device.id != device_id)
        if db.scalar(query):
            raise HTTPException(status_code=409, detail="A device with this name already exists.")
    if "api_key" in values:
        key = values.pop("api_key")
        if key:
            values["api_key_encrypted"] = encrypt_secret(key)
    return values


@router.post("/devices", status_code=201)
def create_device(body: DeviceIn, db: Db, admin: CurrentAdmin):
    require(admin, "network")
    values = _device_values(db, body.model_dump())
    device = Device(**values, last_seen_at=utc_now())
    db.add(device)
    db.flush()
    audit(db, admin.name, "create", "device", device.id, device.name)
    db.commit()
    return _device_row(device, db.get(Area, device.area_id) if device.area_id else None)


@router.patch("/devices/{device_id}")
def update_device(device_id: int, body: DevicePatch, db: Db, admin: CurrentAdmin):
    require(admin, "network")
    device = get_or_404(db, Device, device_id, "Device")
    values = body.model_dump(exclude_unset=True)
    for key in ("name", "kind", "ip_address", "status"):
        if key in values and values[key] is None:
            raise HTTPException(status_code=422, detail=f"{key.replace('_', ' ')} is required.")
    values = _device_values(db, values, device.id)
    changed = apply_patch(device, values)
    if changed:
        detail = ", ".join("api_key" if c == "api_key_encrypted" else c for c in changed)
        audit(db, admin.name, "update", "device", device.id, detail)
    db.commit()
    return _device_row(device, db.get(Area, device.area_id) if device.area_id else None)


@router.delete("/devices/{device_id}", status_code=204)
def delete_device(device_id: int, db: Db, admin: CurrentAdmin):
    require(admin, "delete")
    device = get_or_404(db, Device, device_id, "Device")
    for alert in db.scalars(select(Alert).where(Alert.device_id == device.id)):
        db.delete(alert)
    audit(db, admin.name, "delete", "device", device.id, device.name)
    db.delete(device)
    db.commit()


@router.get("/alerts")
def list_alerts(db: Db, admin: CurrentAdmin, status: str | None = None,
                severity: str | None = None, page: int = Query(default=1, ge=1),
                page_size: int = Query(default=20, ge=1, le=100)):
    query = select(Alert, Device).outerjoin(Device, Alert.device_id == Device.id)
    if status == "active":
        query = query.where(Alert.status != "resolved")
    elif status:
        query = query.where(Alert.status == status)
    if severity:
        query = query.where(Alert.severity == severity)
    rows, total = paginate(db, query, sort_columns={"id": Alert.id, "at": Alert.created_at},
                           sort=None, default_sort="-at", page=page, page_size=page_size)
    items = [{**row_dict(a), "device": d.name if d else None} for a, d in rows]
    return page_body(items, total, page, page_size)


@router.post("/alerts", status_code=201)
def create_alert(body: AlertIn, db: Db, admin: CurrentAdmin):
    require(admin, "network")
    _exists(db, Device, body.device_id, "Device")
    alert = Alert(**body.model_dump())
    db.add(alert)
    db.commit()
    return row_dict(alert)


@router.patch("/alerts/{alert_id}")
def update_alert(alert_id: int, body: AlertPatch, db: Db, admin: CurrentAdmin):
    require(admin, "network")
    alert = get_or_404(db, Alert, alert_id, "Alert")
    alert.status = body.status
    alert.resolved_at = utc_now() if body.status == "resolved" else None
    audit(db, admin.name, body.status, "alert", alert.id, alert.message)
    db.commit()
    return row_dict(alert)


def _pool_row(pool: IpPool, area: Area | None) -> dict:
    data = row_dict(pool)
    data["area"] = area.name if area else None
    data["capacity"] = max(ipaddress.IPv4Network(pool.network).num_addresses - 3, 0)
    return data


@router.get("/ip-pools")
def list_pools(db: Db, admin: CurrentAdmin):
    rows = db.execute(select(IpPool, Area).outerjoin(Area, IpPool.area_id == Area.id)
                      .order_by(IpPool.name)).all()
    return {"items": [_pool_row(*row) for row in rows]}


@router.post("/ip-pools", status_code=201)
def create_pool(body: IpPoolIn, db: Db, admin: CurrentAdmin):
    require(admin, "network")
    _exists(db, Area, body.area_id, "Area")
    network = ipaddress.IPv4Network(body.network)
    if ipaddress.IPv4Address(body.gateway) not in network:
        raise HTTPException(status_code=422, detail="The gateway must be inside the network.")
    for other in db.scalars(select(IpPool)):
        if network.overlaps(ipaddress.IPv4Network(other.network)):
            raise HTTPException(status_code=409, detail=f"Overlaps with pool {other.name}.")
    if db.scalar(select(IpPool.id).where(func.lower(IpPool.name) == body.name.lower())):
        raise HTTPException(status_code=409, detail="A pool with this name already exists.")
    pool = IpPool(**body.model_dump())
    db.add(pool)
    db.flush()
    audit(db, admin.name, "create", "ip_pool", pool.id, f"{pool.name} {pool.network}")
    db.commit()
    return _pool_row(pool, db.get(Area, pool.area_id) if pool.area_id else None)


@router.delete("/ip-pools/{pool_id}", status_code=204)
def delete_pool(pool_id: int, db: Db, admin: CurrentAdmin):
    require(admin, "delete")
    pool = get_or_404(db, IpPool, pool_id, "IP pool")
    audit(db, admin.name, "delete", "ip_pool", pool.id, pool.name)
    db.delete(pool)
    db.commit()


# Resellers -----------------------------------------------------------------

@router.get("/resellers")
def list_resellers(db: Db, admin: CurrentAdmin,
                   q: str | None = Query(default=None, max_length=80),
                   status: str | None = None, page: int = Query(default=1, ge=1),
                   page_size: int = Query(default=20, ge=1, le=100)):
    counts = (select(Customer.reseller_id, func.count(Customer.id).label("n"))
              .where(Customer.status != "terminated").group_by(Customer.reseller_id).subquery())
    query = (select(Reseller, Area, func.coalesce(counts.c.n, 0))
             .outerjoin(Area, Reseller.area_id == Area.id)
             .outerjoin(counts, counts.c.reseller_id == Reseller.id))
    if status:
        query = query.where(Reseller.status == status)
    rows, total = paginate(
        db, query, sort_columns={"id": Reseller.id, "name": Reseller.name,
                                 "balance": Reseller.balance},
        sort=None, default_sort="name", page=page, page_size=page_size, search=q,
        search_columns=(Reseller.name, Reseller.company, Reseller.mobile))
    items = [{**row_dict(r), "area": a.name if a else None, "customers": n} for r, a, n in rows]
    return page_body(items, total, page, page_size)


@router.post("/resellers", status_code=201)
def create_reseller(body: ResellerIn, db: Db, admin: CurrentAdmin):
    require(admin, "billing")
    _exists(db, Area, body.area_id, "Area")
    reseller = Reseller(**body.model_dump())
    db.add(reseller)
    db.flush()
    audit(db, admin.name, "create", "reseller", reseller.id, reseller.name)
    db.commit()
    return row_dict(reseller)


@router.patch("/resellers/{reseller_id}")
def update_reseller(reseller_id: int, body: ResellerPatch, db: Db, admin: CurrentAdmin):
    require(admin, "billing")
    reseller = get_or_404(db, Reseller, reseller_id, "Reseller")
    values = {k: v for k, v in body.model_dump(exclude_unset=True).items()
              if v is not None or k in {"company", "email", "area_id"}}
    _exists(db, Area, values.get("area_id"), "Area")
    changed = apply_patch(reseller, values)
    if changed:
        audit(db, admin.name, "update", "reseller", reseller.id, ", ".join(changed))
    db.commit()
    return row_dict(reseller)


@router.delete("/resellers/{reseller_id}", status_code=204)
def delete_reseller(reseller_id: int, db: Db, admin: CurrentAdmin):
    require(admin, "delete")
    reseller = get_or_404(db, Reseller, reseller_id, "Reseller")
    if db.scalar(select(func.count(Customer.id)).where(Customer.reseller_id == reseller.id)):
        raise HTTPException(status_code=409,
                            detail="Customers are linked to this reseller. Set it inactive instead.")
    audit(db, admin.name, "delete", "reseller", reseller.id, reseller.name)
    db.delete(reseller)
    db.commit()


@router.get("/resellers/{reseller_id}/recharges")
def list_recharges(reseller_id: int, db: Db, admin: CurrentAdmin):
    get_or_404(db, Reseller, reseller_id, "Reseller")
    rows = db.scalars(select(ResellerRecharge).where(ResellerRecharge.reseller_id == reseller_id)
                      .order_by(ResellerRecharge.created_at.desc()).limit(100))
    return {"items": [row_dict(r) for r in rows]}


@router.post("/resellers/{reseller_id}/recharge", status_code=201)
def recharge_reseller(reseller_id: int, body: RechargeIn, db: Db, admin: CurrentAdmin):
    require(admin, "billing")
    reseller = get_or_404(db, Reseller, reseller_id, "Reseller")
    if reseller.status != "active":
        raise HTTPException(status_code=409, detail="This reseller is inactive.")
    recharge = ResellerRecharge(reseller_id=reseller.id, amount=money(body.amount),
                                method=body.method, reference=body.reference,
                                created_by=admin.name)
    db.add(recharge)
    reseller.balance = money(reseller.balance) + recharge.amount
    db.flush()
    audit(db, admin.name, "recharge", "reseller", reseller.id, f"PKR {recharge.amount}")
    db.commit()
    return {**row_dict(recharge), "balance": plain(reseller.balance)}
