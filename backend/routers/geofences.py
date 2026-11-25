from fastapi import APIRouter, Depends, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..database import get_db
from ..models import Geofence
from ..schemas import GeofenceCreate, GeofenceResponse
from ..security import require_operator_write_token

router = APIRouter()


@router.get("/", response_model=list[GeofenceResponse])
async def list_geofences(db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Geofence).order_by(Geofence.name.asc(), Geofence.id.asc()))
    return result.scalars().all()


@router.post("/", response_model=GeofenceResponse, status_code=status.HTTP_201_CREATED)
async def create_geofence(
    data: GeofenceCreate,
    _: None = Depends(require_operator_write_token),
    db: AsyncSession = Depends(get_db),
):
    geofence = Geofence(
        name=data.name.strip(),
        description=data.description.strip() if data.description else None,
        latitude=data.latitude,
        longitude=data.longitude,
        radius=data.radius,
        fence_type=data.fence_type.strip().lower(),
    )
    db.add(geofence)
    await db.commit()
    await db.refresh(geofence)
    return geofence
