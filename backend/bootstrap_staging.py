"""Idempotently create the reference fleet required by the public staging test.

Run manually after a new database is provisioned:
    python -m backend.bootstrap_staging

This command never drops tables, modifies existing vehicles, or writes telemetry.
"""

import asyncio

from sqlalchemy import select

from backend.database import async_session, init_db
from backend.models import Driver, Vehicle, VehicleStatus


FLEET = (
    (1, "B 1234 KJT", "truck", "Hino", "Ranger FL 235 JW", 2022, "Ivander"),
    (2, "B 5678 TGP", "truck", "Mitsubishi", "Colt Diesel FE 74 HD", 2021, "Budi Santoso"),
    (3, "B 9012 XYZ", "truck", "Isuzu", "Giga FVZ 34 P", 2023, "Cahyo Wibowo"),
    (4, "L 3456 ABC", "truck", "UD Trucks", "Quester CDE 280", 2022, "Dedi Kurniawan"),
    (5, "L 7890 DEF", "truck", "Hino", "500 FM 260 JD", 2020, "Eko Prasetyo"),
    (6, "H 2345 GHI", "truck", "Mercedes-Benz", "Actros 2645 LS", 2023, "Fajar Ramadhan"),
    (7, "D 6789 JKL", "truck", "Mitsubishi", "Colt Diesel FE 71", 2019, "Gunawan Hadi"),
    (8, "B 1357 MNO", "trailer", "Hino", "Ranger FL 235 JW", 2021, "Hendra Wijaya"),
    (9, "B 2468 PQR", "truck", "Isuzu", "Elf NMR 71 HD", 2022, "Irfan Hakim"),
    (10, "L 1122 STU", "truck", "Hino", "Dutro 130 MDL", 2020, "Joko Susilo"),
    (11, "B 3344 VWX", "truck", "UD Trucks", "Kuzer RKE 150", 2023, "Kurnia Adi"),
    (12, "H 5566 YZA", "truck", "Mitsubishi", "Colt Diesel FE 84G", 2021, "Lukman Hakim"),
    (13, "B 7788 BCD", "pickup", "Toyota", "Hilux Double Cab 4x4", 2023, "Muhammad Rizki"),
    (14, "D 9900 EFG", "truck", "Isuzu", "Giga FVM 34 W", 2022, "Nur Hidayat"),
    (15, "B 1100 HIJ", "truck", "Hino", "Ranger FM 260 JD", 2020, "Oscar Pranata"),
)


async def bootstrap() -> None:
    created_drivers = 0
    created_vehicles = 0
    await init_db()
    async with async_session() as session:
        for vehicle_id, plate, vehicle_type, brand, model, year, driver_name in FLEET:
            driver = (
                await session.execute(select(Driver).where(Driver.name == driver_name))
            ).scalar_one_or_none()
            if driver is None:
                driver = Driver(name=driver_name, status="active")
                session.add(driver)
                await session.flush()
                created_drivers += 1

            vehicle = (
                await session.execute(select(Vehicle).where(Vehicle.plate_number == plate))
            ).scalar_one_or_none()
            if vehicle is not None:
                if vehicle.id != vehicle_id:
                    raise RuntimeError(f"{plate} exists with ID {vehicle.id}; expected {vehicle_id}")
                continue

            occupied = await session.get(Vehicle, vehicle_id)
            if occupied is not None:
                raise RuntimeError(f"Vehicle ID {vehicle_id} is already used by {occupied.plate_number}")

            session.add(
                Vehicle(
                    id=vehicle_id,
                    plate_number=plate,
                    vehicle_type=vehicle_type,
                    brand=brand,
                    model=model,
                    year=year,
                    status=VehicleStatus.OFFLINE,
                    driver_id=driver.id,
                    speed=0,
                    heading=0,
                    engine_on=False,
                    fuel_level=100,
                    odometer=0,
                )
            )
            created_vehicles += 1
        await session.commit()
    print(f"Bootstrap complete: {created_drivers} drivers, {created_vehicles} vehicles created.")


if __name__ == "__main__":
    asyncio.run(bootstrap())
