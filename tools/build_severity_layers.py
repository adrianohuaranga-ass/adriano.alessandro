import argparse
import json
import math
import unicodedata
from pathlib import Path

import ijson
from shapely import coverage_is_valid, coverage_simplify, make_valid
from shapely.geometry import shape


ROOT = Path(__file__).resolve().parent.parent
DISTRICTS_PATH = ROOT / "data" / "Cartografía_Base" / "Distritos" / "Distritos.geojson"
OUTPUT_DIR = ROOT / "data" / "Modelos_de_Severidad"
SIMPLIFY_TOLERANCE = 0.0007
SOURCE_FILES = {
    "2019": ROOT / "data" / "Año 2019" / "2019.geojson",
    "2022": ROOT / "data" / "Año 2022" / "Final_2022.geojson",
    "2024": ROOT / "data" / "Año 2024" / "Final_2024.geojson",
    "2026": ROOT / "data" / "Año 2026" / "2026.geojson",
}
VALID_CLASSES = {
    "no quemado",
    "severidad baja",
    "severidad moderada",
    "severidad alta",
}
STATISTICS_DIR = OUTPUT_DIR / "estadisticas"


def normalize(value):
    value = unicodedata.normalize("NFD", str(value or ""))
    return "".join(char for char in value if unicodedata.category(char) != "Mn").strip().lower()


def round_geometry(value):
    if isinstance(value, dict):
        return {key: round_geometry(item) for key, item in value.items()}
    if isinstance(value, (tuple, list)):
        if len(value) >= 2 and all(
            isinstance(coordinate, (int, float)) for coordinate in value[:2]
        ):
            return [round(float(coordinate), 6) for coordinate in value]
        return [round_geometry(item) for item in value]
    if isinstance(value, float):
        return round(value, 6)
    return value


def load_cusco_districts():
    geojson = json.loads(DISTRICTS_PATH.read_text(encoding="utf-8"))
    return {
        normalize(feature.get("properties", {}).get("DISTRITO"))
        for feature in geojson.get("features", [])
        if feature.get("properties", {}).get("DEPARTAMEN", "").upper() == "CUSCO"
    }


def area_from_geometry(geometry):
    if geometry.is_empty:
        return 0.0
    _, minimum_latitude, _, maximum_latitude = geometry.bounds
    latitude = math.radians((minimum_latitude + maximum_latitude) / 2)
    eccentricity_squared = 0.0066943799901413165
    denominator = math.sqrt(
        1 - eccentricity_squared * math.sin(latitude) ** 2
    )
    semi_major_axis = 6_378_137
    meridional_radius = (
        semi_major_axis
        * (1 - eccentricity_squared)
        / denominator**3
    )
    prime_vertical_radius = semi_major_axis / denominator
    square_metres_per_degree = (
        meridional_radius
        * prime_vertical_radius
        * math.cos(latitude)
        * (math.pi / 180) ** 2
    )
    area_hectares = abs(geometry.area) * square_metres_per_degree / 10_000
    return area_hectares if math.isfinite(area_hectares) else 0.0


def prepare_feature(feature, year, district_names):
    properties = feature.get("properties") or {}
    district = str(properties.get("DISTRITO") or "").strip()
    district_key = normalize(district)
    if not district_key or district_key not in district_names:
        return None

    department = str(properties.get("DEPARTAMEN") or "").strip()
    if department and normalize(department) != "cusco":
        return None

    class_name = (
        properties.get("Clasificac")
        or properties.get("Class_name")
        or properties.get("Clase")
        or properties.get("clase")
        or ""
    )
    if normalize(class_name) not in VALID_CLASSES:
        raise ValueError(f"{year}: clase de severidad desconocida: {class_name!r}")

    source_geometry = feature.get("geometry")
    if not source_geometry:
        raise ValueError(f"{year}: geometría ausente en {district}")
    geometry = make_valid(shape(source_geometry))
    display_geometry = (
        source_geometry if year == "2019" else geometry
    )

    try:
        area = float(properties.get("Area") or 0)
    except (TypeError, ValueError):
        area = 0.0

    area_source = "attribute"
    if area <= 0:
        area = area_from_geometry(geometry)
        area_source = "geometry"

    output_properties = {
        "DISTRITO": district,
        "Class_name": str(class_name).strip(),
        "Area": area,
        "areaSource": area_source,
    }
    if properties.get("PROVINCIA"):
        output_properties["PROVINCIA"] = properties["PROVINCIA"]

    return {
        "type": "Feature",
        "properties": output_properties,
        "geometry": display_geometry,
    }


def build_statistics(year, features):
    districts = {}
    for feature in features:
        properties = feature.get("properties") or {}
        district_name = str(properties.get("DISTRITO") or "").strip()
        district_key = normalize(district_name)
        class_key = normalize(
            properties.get("Class_name")
            or properties.get("Clasificac")
            or properties.get("Clase")
            or properties.get("clase")
            or ""
        )
        if not district_key:
            raise ValueError(f"{year}: distrito ausente en el resumen de áreas.")
        if class_key not in VALID_CLASSES:
            raise ValueError(
                f"{year}: clase de severidad desconocida: {class_key!r}"
            )

        try:
            area = float(properties.get("Area") or 0)
        except (TypeError, ValueError):
            raise ValueError(
                f"{year}: área no numérica para el distrito {district_name!r}."
            )
        if not math.isfinite(area):
            raise ValueError(
                f"{year}: área no finita para el distrito {district_name!r}."
            )
        if area <= 0:
            continue

        district = districts.setdefault(
            district_key,
            {
                "name": district_name,
                "areas": {class_name: 0.0 for class_name in sorted(VALID_CLASSES)},
                "geometryFallback": False,
            },
        )
        district["areas"][class_key] += area
        district["geometryFallback"] |= properties.get("areaSource") == "geometry"

    return {"year": year, "districts": districts}


def write_year_statistics(year, features):
    STATISTICS_DIR.mkdir(parents=True, exist_ok=True)
    output_path = STATISTICS_DIR / f"{year}.json"
    temporary_path = output_path.with_suffix(".json.tmp")
    with temporary_path.open("w", encoding="utf-8", newline="\n") as output:
        json.dump(
            build_statistics(year, features),
            output,
            ensure_ascii=False,
            separators=(",", ":"),
            allow_nan=False,
        )
    temporary_path.replace(output_path)
    print(
        f"{year}: resumen por distrito -> {output_path.stat().st_size:,} bytes",
        flush=True,
    )


def build_year(year, source_path, district_names):
    if not source_path.is_file():
        raise FileNotFoundError(f"No se encontró el GeoJSON de {year}: {source_path}")

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    output_path = OUTPUT_DIR / f"{year}.geojson"
    temporary_path = output_path.with_suffix(".geojson.tmp")
    features = []
    with source_path.open("rb") as source:
        for feature in ijson.items(source, "features.item", use_float=True):
            prepared = prepare_feature(feature, year, district_names)
            if prepared is None:
                continue
            features.append(prepared)
            if len(features) % 50 == 0:
                print(f"{year}: {len(features)} features procesadas", flush=True)

    if not features:
        raise ValueError(f"No se encontraron polígonos de Cusco para {year}.")

    geometries = [feature["geometry"] for feature in features]
    if year == "2019":
        display_geometries = geometries
    elif coverage_is_valid(geometries):
        display_geometries = coverage_simplify(
            geometries,
            tolerance=SIMPLIFY_TOLERANCE,
            simplify_boundary=True,
        )
    else:
        print(
            f"{year}: cobertura con solapes o bordes no coincidentes; "
            "se conservan las geometrías reparadas sin simplificación adicional.",
            flush=True,
        )
        display_geometries = geometries
    geometry_area_count = sum(
        feature["properties"]["areaSource"] == "geometry" for feature in features
    )

    with temporary_path.open("w", encoding="utf-8", newline="\n") as output:
        output.write(
            json.dumps(
                {"type": "FeatureCollection", "name": f"Modelos de Severidad {year}"},
                ensure_ascii=False,
                separators=(",", ":"),
            )[:-1]
        )
        output.write(',"features":[')

        for index, (feature, geometry) in enumerate(
            zip(features, display_geometries)
        ):
            if index:
                output.write(",")
            geometry_data = (
                geometry if isinstance(geometry, dict) else geometry.__geo_interface__
            )
            feature["geometry"] = round_geometry(geometry_data)
            output.write(
                json.dumps(
                    feature,
                    ensure_ascii=False,
                    separators=(",", ":"),
                    allow_nan=False,
                )
            )

        output.write("]}")

    temporary_path.replace(output_path)
    write_year_statistics(year, features)
    print(
        f"{year}: {len(features)} features; "
        f"{geometry_area_count} áreas calculadas desde geometría; "
        f"{output_path.stat().st_size:,} bytes -> {output_path}",
        flush=True,
    )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--years",
        nargs="+",
        choices=SOURCE_FILES,
        default=list(SOURCE_FILES),
    )
    parser.add_argument(
        "--from-display-copies",
        action="store_true",
        help="Repair and simplify existing display copies instead of rereading source files.",
    )
    parser.add_argument(
        "--statistics-only",
        action="store_true",
        help="Generate lightweight year summaries from existing display GeoJSON files.",
    )
    arguments = parser.parse_args()
    district_names = load_cusco_districts()
    if arguments.statistics_only:
        for year in arguments.years:
            source_path = OUTPUT_DIR / f"{year}.geojson"
            if not source_path.is_file():
                raise FileNotFoundError(
                    f"No se encontró el GeoJSON de {year}: {source_path}"
                )
            with source_path.open("rb") as source:
                write_year_statistics(
                    year,
                    ijson.items(source, "features.item", use_float=True),
                )
        return

    source_files = (
        {year: OUTPUT_DIR / f"{year}.geojson" for year in SOURCE_FILES}
        if arguments.from_display_copies
        else SOURCE_FILES
    )
    for year in arguments.years:
        build_year(year, source_files[year], district_names)


if __name__ == "__main__":
    main()
