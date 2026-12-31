#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Extraction des donnees du dashboard Satisfactory.

Sources :
  - la sauvegarde .sav (la derniere sauvegarde du dossier de sauvegardes du joueur) ;
  - les fichiers Docs du jeu installe (en-US.json + fr.json) pour les recettes, items, icones ;
  - la carte du jeu georeferencee (assets/img/carte_monde.jpg deja fournie).

Sorties :
  - assets/data/dashboard-data.js  (window.DASHBOARD_DATA = {...}) ;
  - assets/data/dashboard-data.json ;
  - data/icon_manifest.json (liste des icones a extraire du jeu, via extract_tool).

Usage :
  python scripts/extract_dashboard.py
  python scripts/extract_dashboard.py --extractor "C:\\...\\extract_tool.exe"
"""

from __future__ import annotations

import argparse
import ast
import collections
import datetime as _dt
import json
import math
import os
import re
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT / "scripts" / "libs") not in sys.path:
    sys.path.insert(0, str(ROOT / "scripts" / "libs"))
try:
    import satisfactory_save
except ImportError as exc:  # pragma: no cover
    raise SystemExit("satisfactory_save introuvable : vérifiez le dossier scripts/libs/.") from exc


def find_default_save() -> Path | None:
    """Dernière sauvegarde Satisfactory trouvée dans le dossier de sauvegardes du joueur."""
    import os
    base = Path(os.environ.get("LOCALAPPDATA", "")) / "FactoryGame" / "Saved" / "SaveGames"
    if not base.is_dir():
        return None
    saves = list(base.glob("*/*.sav"))
    return max(saves, key=lambda p: p.stat().st_mtime) if saves else None


DEFAULT_SAVE = find_default_save() or Path("save.sav")
DEFAULT_DOCS = Path(r"C:\Program Files (x86)\Steam\steamapps\common\Satisfactory\CommunityResources\Docs")

# ---------------------------------------------------------------------------
# Referentiels metier
# ---------------------------------------------------------------------------

# Machines dont la consommation dépend de la recette (oscille entre un min et un max pendant le cycle)
VARIABLE_POWER_CLASSES = {
    "Build_HadronCollider_C",   # Accélérateur de particules
    "Build_Converter_C",        # Convertisseur
    "Build_QuantumEncoder_C",   # Encodeur quantique
}

# Consommation d'eau des generateurs (m3/min par MW produit), d'apres le jeu :
#  - centrale au charbon : 45 m3/min a 75 MW  -> 0,6 m3/min/MW
#  - centrale nucleaire  : 240 m3/min a 2500 MW -> 0,096 m3/min/MW
GEN_WATER_PER_MW = {
    "Build_GeneratorCoal_C": 0.6,
    "Build_GeneratorNuclear_C": 0.096,
}

MACHINE_SUBCATEGORY = {
    # transformation
    "Build_ConstructorMk1_C": "Transformation",
    "Build_AssemblerMk1_C": "Transformation",
    "Build_ManufacturerMk1_C": "Transformation",
    "Build_SmelterMk1_C": "Transformation",
    "Build_FoundryMk1_C": "Transformation",
    "Build_OilRefinery_C": "Transformation",
    "Build_Blender_C": "Transformation",
    "Build_Packager_C": "Transformation",
    "Build_HadronCollider_C": "Transformation",
    "Build_QuantumEncoder_C": "Transformation",
    "Build_Converter_C": "Transformation",
    "Build_ResourceSink_C": "Transformation",
    # extraction
    "Build_MinerMk1_C": "Extraction",
    "Build_MinerMk2_C": "Extraction",
    "Build_MinerMk3_C": "Extraction",
    "Build_OilPump_C": "Extraction",
    "Build_WaterPump_C": "Extraction",
    "Build_FrackingExtractor_C": "Extraction",
    "Build_FrackingSmasher_C": "Extraction",
}

POWER_CATEGORY_BY_PREFIX = [
    ("Build_Constructor", "production"),
    ("Build_Assembler", "production"),
    ("Build_Manufacturer", "production"),
    ("Build_Smelter", "production"),
    ("Build_Foundry", "production"),
    ("Build_OilRefinery", "production"),
    ("Build_Blender", "production"),
    ("Build_Packager", "production"),
    ("Build_HadronCollider", "production"),
    ("Build_QuantumEncoder", "production"),
    ("Build_Converter", "production"),
    ("Build_ResourceSink", "production"),
    ("Build_Miner", "extraction"),
    ("Build_OilPump", "extraction"),
    ("Build_WaterPump", "extraction"),
    ("Build_Fracking", "extraction"),
    ("Build_PipelinePump", "logistics"),
    ("Build_PipeHyperStart", "logistics"),
    ("Build_DroneStation", "logistics"),
    ("Build_Train", "transport"),
    ("BP_Locomotive", "transport"),
    ("Build_Elevator", "transport"),
    ("Build_CeilingLight", "lighting"),
    ("Build_StreetLight", "lighting"),
    ("Build_Floodlight", "lighting"),
    ("Build_SpaceElevator", "other"),
]

CATEGORY_LABELS = {
    "production": "Production",
    "extraction": "Extraction",
    "generator": "Générateurs",
    "logistics": "Logistique",
    "transport": "Transport",
    "lighting": "Éclairage",
    "other": "Autres",
}
CATEGORY_COLORS = {
    "production": "#ff9f1c",
    "extraction": "#3fb8ff",
    "generator": "#ff4d8d",
    "logistics": "#38bdf8",
    "transport": "#2de2e6",
    "lighting": "#f6c453",
    "other": "#a78bfa",
}

# Ordre d'affichage de quelques types de generateurs
GENERATOR_ORDER = {
    "Build_GeneratorNuclear_C": 0,
    "Build_GeneratorFuel_C": 1,
    "Build_AlienPowerBuilding_C": 2,
    "Build_GeneratorCoal_C": 3,
    "Build_GeneratorBiomass_Automated_C": 4,
    "Build_GeneratorGeoThermal_C": 5,
    "Build_GeneratorIntegratedBiomass_C": 6,
}

# Noms des principaux pôles industriels (par taille décroissante de composante, nord = +Y en haut)
CLUSTER_NAMES = [
    "Usine principale",
    "Pôle Nord · Composants",
    "Pôle Ouest · Raffinage & carburant",
    "Pôle Nord · Convertisseurs",
    "Pôle Centre · Fonderie avancée",
    "Pôle Nord-Ouest · Pompes à eau",
    "Avant-poste Est · Pompes à eau",
    "Pôle Centre · Charbon & biomasse",
]

# Libelles de repli (classes absentes des Docs ou non traduites)
MANUAL_NAMES = {
    "BP_DropPod_C": "Drop pod",
    "BP_Locomotive_C": "Locomotive",
    "Build_GeneratorIntegratedBiomass_C": "Centrale biomasse intégrée",
    "Build_GeneratorBiomass_Automated_C": "Centrale biomasse",
    "Build_PowerStorageMk1_C": "Batterie (Power Storage)",
    "Build_AlienPowerBuilding_C": "Augmentateur alien",
    "Build_FrackingSmasher_C": "Pressuriseur de puits",
    "Build_PipeHyperStart_C": "Entrée d'hyper-tube",
    "Build_CeilingLight_C": "Plafonnier",
    "Build_StreetLight_C": "Lampadaire",
    "Build_FloodlightWall_C": "Projecteur mural",
    "Build_Elevator_C": "Ascenseur",
}

# ---------------------------------------------------------------------------
# Utilitaires
# ---------------------------------------------------------------------------


def short_name(path: str) -> str:
    if not path:
        return ""
    path = str(path)
    return path.rsplit(".", 1)[-1] if "." in path.rsplit("/", 1)[-1] else path.rsplit("/", 1)[-1]


def props(obj) -> dict:
    try:
        target = obj.Object if hasattr(obj, "Object") and hasattr(obj.Object, "Properties") else obj
        return {p.Name.toString(): p for p in target.Properties}
    except Exception:
        return {}


def pvalue(prop):
    return prop.Value if hasattr(prop, "Value") else prop


def refpath(prop) -> str:
    if prop is None:
        return ""
    v = pvalue(prop)
    return getattr(v, "PathName", str(v))


def struct_fields(prop) -> dict:
    return {q.Name.toString(): q for q in prop.Data}


def vec3(v):
    return (float(v.X), float(v.Y), float(v.Z))


def quat(q):
    return (float(q.X), float(q.Y), float(q.Z), float(q.W))


def qrotate(q, v):
    """Rotation d'un vecteur (x,y,z) par un quaternion UE (x,y,z,w)."""
    qx, qy, qz, w = q
    vx, vy, vz = v
    tx = 2.0 * (qy * vz - qz * vy)
    ty = 2.0 * (qz * vx - qx * vz)
    tz = 2.0 * (qx * vy - qy * vx)
    return (
        vx + w * tx + (qy * tz - qz * ty),
        vy + w * ty + (qz * tx - qx * tz),
        vz + w * tz + (qx * ty - qy * tx),
    )


def pretty_class(cn: str) -> str:
    s = cn
    for pre in ("Build_", "BP_"):
        if s.startswith(pre):
            s = s[len(pre):]
    if s.endswith("_C"):
        s = s[:-2]
    s = re.sub(r"(?<=[a-z0-9])(?=[A-Z])", " ", s)
    s = s.replace("Mk ", "Mk").replace("_", " ")
    return s.strip()


ICON_KEYS = {"icon", "machineIcon", "generatorIcon", "fuelIcon", "byproductIcon", "ic"}


def strip_missing_icons(obj, have_icons):
    """Ne référence pas une icône absente du dossier local (saves importées avec de nouveaux items)."""
    if isinstance(obj, dict):
        for k, v in list(obj.items()):
            if k in ICON_KEYS and isinstance(v, str) and v not in have_icons:
                obj[k] = None
            elif isinstance(v, (dict, list)):
                strip_missing_icons(v, have_icons)
    elif isinstance(obj, list):
        for v in obj:
            if isinstance(v, (dict, list)):
                strip_missing_icons(v, have_icons)


def natural_key(s: str):
    return [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", s)]


# ---------------------------------------------------------------------------
# Docs du jeu
# ---------------------------------------------------------------------------

RING_RE = re.compile(r"ItemClass=\"([^\"]*?)\"")
AMOUNT_RE = re.compile(r"Amount=([0-9.eE+-]+)")


def parse_item_list(raw: str):
    out = []
    if not raw:
        return out
    for m in RING_RE.finditer(raw):
        base = m.group(1).rsplit("/", 1)[-1]
        cn = re.sub(r"[^A-Za-z0-9_]", "", base.split(".")[-1])
        am = AMOUNT_RE.search(raw[m.end():])
        if am:
            out.append((cn, float(am.group(1))))
    return out


def parse_icon(text: str):
    if not text or not text.startswith("Texture2D "):
        return None
    path = text[len("Texture2D "):].strip()
    base = path.rsplit("/", 1)[-1]
    name = base.split(".")[0]
    return {"file": name + ".png", "path": path}


_CLEARANCE_RE = re.compile(
    r"ClearanceBox=\(Min=\(X=\(?(-?[\d.]+)\)?,Y=\(?(-?[\d.]+)\)?,Z=\(?(-?[\d.]+)\)?\)"
    r",Max=\(X=\(?(-?[\d.]+)\)?,Y=\(?(-?[\d.]+)\)?,Z=\(?(-?[\d.]+)\)?\)")


class GameDocs:
    def __init__(self, docs_dir: Path):
        self.en = {g["NativeClass"]: g.get("Classes", []) for g in json.loads((docs_dir / "en-US.json").read_text(encoding="utf-16"))}
        self.fr = {g["NativeClass"]: g.get("Classes", []) for g in json.loads((docs_dir / "fr.json").read_text(encoding="utf-16"))}

        self.E = {}
        self.F = {}
        for group, classes in self.en.items():
            for c in classes:
                cn = c.get("ClassName")
                if cn:
                    self.E[cn] = (group, c)
        for group, classes in self.fr.items():
            for c in classes:
                cn = c.get("ClassName")
                if cn:
                    self.F[cn] = (group, c)

        # Descripteurs -> icones
        self.icon_by_desc = {}
        for cn, (group, c) in self.E.items():
            if cn.startswith("Desc_"):
                ic = parse_icon(c.get("mSmallIcon", ""))
                if ic:
                    self.icon_by_desc[cn] = ic
                    # variante francaise eventuelle
                    fc = self.F.get(cn)
                    if fc and fc[1].get("mSmallIcon"):
                        fic = parse_icon(fc[1].get("mSmallIcon", ""))
                        if fic:
                            self.icon_by_desc[cn] = fic

        # Recettes
        self.recipes = {}
        for cn, (group, c) in self.E.items():
            if "FGRecipe" not in group or not cn.startswith("Recipe_"):
                continue
            dur = 0.0
            try:
                dur = float(c.get("mManufactoringDuration", "0") or 0)
            except Exception:
                pass
            ing = parse_item_list(c.get("mIngredients", ""))
            prod = parse_item_list(c.get("mProduct", ""))
            built = sorted(set(re.findall(r"Build_[A-Za-z0-9_]+_C", str(c.get("mProducedIn", "")))))
            if not built:
                for key in ("mProducedIn", "mManufacturingMachine"):
                    built = sorted(set(re.findall(r"Build_[A-Za-z0-9_]+_C", str(c.get(key, "")))))
            fr_name = self._fr_name(cn) or c.get("mDisplayName") or cn
            try:
                var_const = float(c.get("mVariablePowerConsumptionConstant", "0") or 0)
            except Exception:
                var_const = 0.0
            try:
                var_factor = float(c.get("mVariablePowerConsumptionFactor", "1") or 1)
            except Exception:
                var_factor = 1.0
            self.recipes[cn] = {
                "key": cn, "name": fr_name, "duration": dur, "ingredients": ing, "products": prod,
                "var_const": var_const, "var_factor": var_factor, "built": built,
            }

    def _fr_name(self, cn: str):
        x = self.F.get(cn)
        if x and x[1].get("mDisplayName"):
            return x[1]["mDisplayName"]
        return None

    def class_name(self, cn: str, fallback: str | None = None) -> str:
        nm = self._fr_name(cn)
        if nm:
            return nm
        x = self.E.get(cn)
        if x and x[1].get("mDisplayName"):
            return x[1]["mDisplayName"]
        if fallback:
            return fallback
        return MANUAL_NAMES.get(cn) or pretty_class(cn)

    def seed_name(self, cn: str) -> str:
        nm = self._fr_name(cn)
        if nm:
            return nm
        x = self.E.get(cn)
        if x and x[1].get("mDisplayName"):
            return x[1]["mDisplayName"]
        return pretty_class(cn)

    def item_form(self, cn: str) -> str:
        x = self.E.get(cn)
        if x:
            return x[1].get("mForm") or "RF_SOLID"
        return "RF_SOLID"

    def item_energy(self, cn: str) -> float:
        x = self.E.get(cn)
        if x:
            try:
                return float(x[1].get("mEnergyValue", "0") or 0)
            except Exception:
                return 0.0
        return 0.0

    def item_icon(self, cn: str):
        x = self.E.get(cn)
        if x:
            ic = parse_icon(x[1].get("mSmallIcon", ""))
            if ic:
                return ic
        return self.icon_by_desc.get(cn)

    def build_icon(self, build_cls: str):
        # Build_ConstructorMk1_C -> Desc_ConstructorMk1_C
        cands = []
        if build_cls.startswith("Build_"):
            cands.append("Desc_" + build_cls[len("Build_"):])
            cands.append("Desc_" + build_cls[len("Build_"):].replace("Mk", "MK"))
        if build_cls == "BP_Locomotive_C":
            cands += ["Desc_Locomotive_C", "Desc_TrainLocomotive_C"]
        if build_cls == "BP_DropPod_C":
            cands += ["Desc_DropPod_C", "Desc_CrashSite_C"]
        for c in cands:
            if c in self.icon_by_desc:
                return self.icon_by_desc[c]
        return None

    def is_fluid(self, cn: str) -> bool:
        return self.item_form(cn) in ("RF_LIQUID", "RF_GAS")

    def unit(self, cn: str) -> str:
        return "m³/min" if self.is_fluid(cn) else "u/min"

    def ui_amount(self, cn: str, amount: float) -> float:
        # Les fluides sont stockes en litres dans les donnees du jeu (6 000 L = 6 m3).
        return amount / 1000.0 if self.is_fluid(cn) else amount

    def form_label(self, cn: str) -> str:
        return {"RF_LIQUID": "Liquide", "RF_GAS": "Gaz", "RF_SOLID": "Solide"}.get(self.item_form(cn), "Solide")

    def power_spec(self, build_cls: str) -> dict:
        """Caractéristiques de puissance d'une classe de bâtiment (Docs du jeu)."""
        spec = {"base": 0.0, "exp": 1.321929, "boost_exp": 2.0}
        x = self.E.get(build_cls)
        if not x:
            return spec
        c = x[1]
        for key, field in (("base", "mPowerConsumption"), ("exp", "mPowerConsumptionExponent"),
                           ("boost_exp", "mProductionBoostPowerConsumptionExponent")):
            if c.get(field) is not None:
                try:
                    spec[key] = float(c.get(field))
                except Exception:
                    pass
        return spec

    def is_variable_power_class(self, build_cls: str) -> bool:
        return build_cls in VARIABLE_POWER_CLASSES

    def footprint(self, build_cls: str):
        """Emprise (largeur X, profondeur Y, hauteur Z) en metres d'apres mClearanceData (Docs)."""
        x = self.E.get(build_cls)
        if not x:
            return None
        m = _CLEARANCE_RE.search(str(x[1].get("mClearanceData", "")))
        if not m:
            return None
        try:
            x0, y0, z0, x1, y1, z1 = (float(v) for v in m.groups())
        except Exception:
            return None
        w, d, h = (x1 - x0) / 100.0, (y1 - y0) / 100.0, (z1 - z0) / 100.0
        if w <= 0 or d <= 0:
            return None
        return (round(w, 1), round(d, 1), round(h, 1))

    def generator_fuel_table(self, build_cls: str):
        x = self.E.get(build_cls)
        if not x:
            return []
        c = x[1]
        raw = c.get("mFuel")
        if not raw:
            return []
        if isinstance(raw, list):
            return [d for d in raw if isinstance(d, dict)]
        try:
            v = ast.literal_eval(raw)
            if isinstance(v, list):
                return [d for d in v if isinstance(d, dict)]
        except Exception:
            pass
        return []


# ---------------------------------------------------------------------------
# Lecture de la sauvegarde : construction (acteurs + instances legeres)
# ---------------------------------------------------------------------------

BUILDABLE_ROOTS = ("/Game/FactoryGame/Buildable/", "/Game/FactoryGame/Prototype/Buildable/")


def is_buildable(class_path: str) -> bool:
    return any(r in class_path for r in BUILDABLE_ROOTS) or short_name(class_path).lower().startswith("build_")


def keep_actor(class_path: str) -> bool:
    if not is_buildable(class_path):
        return False
    name = short_name(class_path)
    if "/Buildable/Vehicle/VehiclePath/" in class_path or name.startswith("Build_VehiclePath"):
        return False
    if "DroneTransport" in name:
        return False
    return True


SPLINE_NAMES = ("ConveyorBelt", "Pipeline", "RailroadTrack", "PipeHyper")
LIFT_NAMES = ("ConveyorLift",)
WIRE_NAMES = ("PowerLine", "Wire")
SPLINE_EXCEPTIONS = (
    "PipelineJunction", "PipelinePump", "PipelineSupport", "PipelineFlowIndicator",
    "PipeHyperStart", "PipeHyperSupport",
)


def spline_kind(class_path: str):
    name = short_name(class_path)
    if any(e in name for e in SPLINE_EXCEPTIONS):
        return None
    if any(w in name for w in LIFT_NAMES):
        return "lift"
    if any(w in name for w in WIRE_NAMES):
        return "wire"
    if any(w in name for w in SPLINE_NAMES):
        return "spline"
    return None


def classify(class_path: str) -> str:
    name = short_name(class_path)
    path = class_path
    if "Sign" in name:
        return "signs"
    if any(s in path for s in ("/Building/Foundation/", "/Building/Pillars/", "/Building/Ramp/")):
        return "foundations"
    if any(s in path for s in ("/Building/Wall/", "/Building/Roof/", "/Building/Doors/")):
        return "walls"
    if any(s in path for s in ("/Beams/", "/Building/", "/Events/")) or any(
            s in name for s in ("CeilingLight", "LightsControlPanel")):
        return "decor"
    if any(s in name for s in ("Generator", "PowerPole", "PowerLine", "PowerTower", "PowerStorage",
                               "PowerSwitch")):
        return "power"
    if "/Train/" in path or "/Vehicle/" in path or "RailroadTrack" in name or "TruckStation" in name:
        return "transport"
    if any(s in name for s in ("Conveyor", "Pipe", "Valve", "FoundationPassthrough", "Storage",
                               "IndustrialTank", "DroneStation", "HyperTube")):
        return "logistics"
    if "/Buildable/Factory/" in path:
        return "production"
    return "other"


def _spline_from_prop(prop):
    pts = []
    for entry in prop.Value.Values:
        f = struct_fields(entry)
        pts.append((
            vec3(f["Location"].Value.Data),
            vec3(f["ArriveTangent"].Value.Data),
            vec3(f["LeaveTangent"].Value.Data),
        ))
    return tuple(pts)


def _wire_ends(prop):
    for entry in prop.Value.Values:
        locs = [q.Value.Data for q in entry.Data if q.Name.toString() == "Locations"]
        if len(locs) >= 2:
            return (vec3(locs[0]), vec3(locs[1]))
    return None


def read_records(objs):
    """Retourne les constructions (acteurs + instances legeres) avec position en metres UE."""
    records = []
    for o in objs:
        class_path = str(o.BaseHeader.ClassName)
        if o.isActor() and keep_actor(class_path):
            p = props(o)
            t = o.Header.Transform
            loc = vec3(t.Translation)
            rot = quat(t.Rotation)
            rec = {
                "cls": short_name(class_path),
                "path": class_path,
                "loc_cm": loc,
                "rot": rot,
                "ref": str(o.BaseHeader.Reference.PathName),
            }
            if "mSplineData" in p:
                try:
                    rec["spline"] = _spline_from_prop(p["mSplineData"])
                except Exception:
                    pass
            if "mWireInstances" in p:
                try:
                    rec["wire"] = _wire_ends(p["mWireInstances"])
                except Exception:
                    pass
            records.append(rec)
        if "LightweightBuildableSubsystem" in class_path:
            sub = o.Object.mBuildableClassToInstanceArray
            for key, instances in zip(sub.Keys, sub.Values):
                if not len(instances):
                    continue
                kp = str(key.PathName)
                if not keep_actor(kp):
                    continue
                cname = short_name(kp)
                for inst in instances:
                    t = inst.Transform
                    records.append({
                        "cls": cname,
                        "path": kp,
                        "loc_cm": vec3(t.Translation),
                        "rot": quat(t.Rotation),
                        "ref": None,
                    })
    return records


# ---------------------------------------------------------------------------
# Calculs principaux
# ---------------------------------------------------------------------------


def build_dashboard(save_path: Path, docs_dir: Path, generated_at: str, extractor: str | None = None,
                    source_name: str | None = None, out_dir: Path | None = None):
    t0 = time.time()
    docs = GameDocs(docs_dir)
    print(f"[docs] {len(docs.recipes)} recettes, {len(docs.icon_by_desc)} icones de descripteurs")

    sg = satisfactory_save.SaveGame(str(save_path))
    header = sg.mSaveHeader
    objs = sg.allSaveObjects()
    print(f"[save] {len(objs)} objets, version {header.SaveVersion}, build {header.BuildVersion}")

    actors_by_ref = {}
    all_objs_by_ref = {}
    for o in objs:
        try:
            rp = str(o.BaseHeader.Reference.PathName)
        except Exception:
            continue
        all_objs_by_ref[rp] = o
        if o.isActor():
            actors_by_ref[rp] = o

    def save_date_str():
        try:
            return header.SaveDateTime.toString()
        except Exception:
            try:
                return str(header.SaveDateTime)
            except Exception:
                return ""

    save_date = save_date_str()
    display_source = source_name or save_path.name
    fallback_name = Path(display_source).stem or save_path.stem or "Sauvegarde Satisfactory"
    meta = {
        "saveName": str(header.SaveName or "").strip() or fallback_name,
        "sessionName": str(header.SessionName or "").strip() or fallback_name,
        "saveDate": save_date,
        "saveVersion": int(header.SaveVersion),
        "buildVersion": int(header.BuildVersion),
        "playHours": round(float(header.PlayDurationSeconds) / 3600.0, 2),
        "fileSize": save_path.stat().st_size if save_path.exists() else None,
        "sourceFile": display_source,
        "generatedAt": generated_at,
        "blenderProject": "Narvalo_autosave_2.blend" if (display_source or "").endswith("_autosave_2.sav") else None,
    }

    # ------------------------------------------------------------------
    # 1. ELECTRICITE : composants FGPowerInfoComponent rattaches a leur acteur
    # ------------------------------------------------------------------
    power_stats = {}  # cls -> dict
    actor_power = {}  # actor_ref -> {tc, output, cons_active, gen_active}

    def stat_for(cls):
        return power_stats.setdefault(cls, {
            "cls": cls, "count": 0, "cons_active": 0, "prod_active": 0,
            "sum_in": 0.0, "sum_out": 0.0, "sum_min": 0.0, "sum_max": 0.0,
            "variable_count": 0, "is_generator": False,
        })

    for o in objs:
        if short_name(o.BaseHeader.ClassName) != "FGPowerInfoComponent":
            continue
        rp = str(o.BaseHeader.Reference.PathName)
        owner_ref = rp.rsplit(".", 1)[0]
        a = actors_by_ref.get(owner_ref)
        if a is None:
            continue
        cls = short_name(a.BaseHeader.ClassName)
        if not keep_actor(a.BaseHeader.ClassName):
            continue
        p = props(o)
        tc = float(pvalue(p["mTargetConsumption"])) if "mTargetConsumption" in p else 0.0
        prod = 0.0
        if "mDynamicProductionCapacity" in p:
            prod = float(pvalue(p["mDynamicProductionCapacity"]))
        elif "mBaseProduction" in p:
            prod = float(pvalue(p["mBaseProduction"]))
        if not tc and not prod and not p:
            continue
        st = stat_for(cls)
        st["count"] += 1
        st["sum_in"] += tc
        st["sum_out"] += prod
        ca = tc > 0.1001
        ga = prod > 0.0
        if ca:
            st["cons_active"] += 1
        if ga:
            st["prod_active"] += 1
            st["is_generator"] = True
        actor_power[owner_ref] = {"tc": tc, "output": prod, "cons_active": ca, "gen_active": ga}

    # Types generateurs : comptes sur les acteurs (certains n'ont aucun composant actif)
    generator_actor_counts = collections.Counter()
    for ref, a in actors_by_ref.items():
        cls = short_name(a.BaseHeader.ClassName)
        if not keep_actor(a.BaseHeader.ClassName):
            continue
        if "Generator" in cls or "AlienPowerBuilding" in cls:
            generator_actor_counts[cls] += 1
    for cls, n in generator_actor_counts.items():
        st = stat_for(cls)
        st["is_generator"] = True
        st["count"] = n

    def power_category(cls):
        for prefix, cat in POWER_CATEGORY_BY_PREFIX:
            if cls.startswith(prefix):
                return cat
        return "other"

    power_rows = []
    for cls, st in power_stats.items():
        if st["is_generator"] or "Generator" in cls or "AlienPowerBuilding" in cls:
            cat = "generator"
        else:
            cat = power_category(cls)
        n = st["count"]
        if n <= 0:
            continue
        if not st["is_generator"] and st["sum_in"] <= 0:
            continue
        if st["is_generator"]:
            active = st["prod_active"]
            avg_active_in = 0.0
            avg_active_out = st["sum_out"] / active if active else 0.0
        else:
            active = st["cons_active"]
            avg_active_in = st["sum_in"] / active if active else 0.0
            avg_active_out = 0.0
        power_rows.append({
            "cls": cls,
            "name": docs.class_name(cls),
            "icon": (docs.build_icon(cls) or {}).get("file"),
            "category": cat,
            "categoryLabel": CATEGORY_LABELS[cat],
            "count": n,
            "active": active,
            "avgInputAll": st["sum_in"] / n,
            "avgInputActive": avg_active_in,
            "totalInput": st["sum_in"],
            "avgOutputAll": st["sum_out"] / n,
            "avgOutputActive": avg_active_out,
            "totalOutput": st["sum_out"],
            "isGenerator": st["is_generator"],
        })

    # tri : producteurs par sortie decroissante, puis consommateurs par entree decroissante
    power_rows.sort(key=lambda r: (0 if r["isGenerator"] else 1,
                                   -(r["totalOutput"] if r["isGenerator"] else r["totalInput"]),
                                   r["name"].lower()))

    # Batteries
    battery_count = 0
    battery_stored = 0.0
    battery_capacity = 0.0
    for ref, a in actors_by_ref.items():
        if short_name(a.BaseHeader.ClassName) != "Build_PowerStorageMk1_C":
            continue
        battery_count += 1
        p = props(a)
        battery_stored += float(pvalue(p["mPowerStore"])) if "mPowerStore" in p else 0.0
        battery_capacity += 100.0  # capacite Doc : 100 MWh par batterie

    circuits = sum(1 for o in objs if short_name(o.BaseHeader.ClassName) == "FGPowerCircuit")
    wire_count = sum(1 for o in objs if o.isActor() and short_name(o.BaseHeader.ClassName) == "Build_PowerLine_C")

    total_prod = sum(r["totalOutput"] for r in power_rows)
    total_cons = sum(r["totalInput"] for r in power_rows)
    source_rows = sorted([r for r in power_rows if r["totalOutput"] > 0 or r["isGenerator"]],
                         key=lambda r: (GENERATOR_ORDER.get(r["cls"], 99), -r["totalOutput"]))
    sources = []
    source_colors = ["#ffb347", "#39c5ff", "#c084fc", "#ff6b6b", "#7ee081", "#ffd166"]
    for i, r in enumerate(source_rows):
        if r["totalOutput"] <= 0 and r["count"] == 0:
            continue
        sources.append({
            "cls": r["cls"], "name": r["name"], "icon": r["icon"], "count": r["count"],
            "active": r["active"], "totalOutput": r["totalOutput"], "avgOutputAll": r["avgOutputAll"],
            "avgOutputActive": r["avgOutputActive"],
            "share": (100.0 * r["totalOutput"] / total_prod) if total_prod else 0.0,
            "color": source_colors[i % len(source_colors)],
        })

    consumer_rows = sorted([r for r in power_rows if not r["isGenerator"] and r["totalInput"] > 0],
                           key=lambda r: -r["totalInput"])
    consumer_categories = []
    for cat in ("production", "extraction", "logistics", "transport", "lighting", "other"):
        rows = [r for r in consumer_rows if r["category"] == cat]
        if not rows:
            continue
        tot = sum(r["totalInput"] for r in rows)
        consumer_categories.append({
            "key": cat, "label": CATEGORY_LABELS[cat], "color": CATEGORY_COLORS[cat],
            "totalMW": tot, "count": sum(r["count"] for r in rows),
            "active": sum(r["active"] for r in rows),
            "share": (100.0 * tot / total_cons) if total_cons else 0.0,
        })
    consumer_categories.sort(key=lambda c: -c["totalMW"])

    electricity = {
        "totalProductionMW": total_prod,
        "totalConsumptionMW": total_cons,
        "balanceMW": total_prod - total_cons,
        "usagePct": (100.0 * total_cons / total_prod) if total_prod else 0.0,
        "sources": sources,
        "consumers": consumer_rows,
        "allRows": power_rows,
        "consumerCategories": consumer_categories,
        "battery": {
            "count": battery_count, "storedMWh": battery_stored, "capacityMWh": battery_capacity,
            "chargePct": (100.0 * battery_stored / battery_capacity) if battery_capacity else 0.0,
        },
        "circuits": circuits,
        "wires": wire_count,
    }
    print(f"[power] production {total_prod:.1f} MW, consommation {total_cons:.1f} MW, "
          f"{len(power_rows)} types, {battery_count} batteries, {circuits} circuits")

    # ------------------------------------------------------------------
    # 2. RECETTES ACTIVES -> consommations / productions de ressources
    # ------------------------------------------------------------------
    recipe_rows = {}
    inputs_total = collections.defaultdict(float)
    outputs_total = collections.defaultdict(float)
    recipe_actor_count = 0
    skipped_active = 0

    # Informations par acteur pour la carte (recette configuree, etat, puissance)
    actor_recipe = {}
    for ref, a in actors_by_ref.items():
        if not keep_actor(a.BaseHeader.ClassName):
            continue
        p = props(a)
        if "mCurrentRecipe" not in p:
            continue
        cls = short_name(a.BaseHeader.ClassName)
        rc = short_name(refpath(p["mCurrentRecipe"]))
        rec = docs.recipes.get(rc)
        producing = bool(pvalue(p["mIsProducing"])) if "mIsProducing" in p else False
        ap = actor_power.get(ref, {"tc": 0.0, "output": 0.0, "cons_active": False, "gen_active": False})
        actor_recipe[ref] = {
            "cls": cls, "recipeKey": rc, "recipeName": rec["name"] if rec else pretty_class(rc),
            "active": producing and ap["tc"] > 0.1001, "powerMW": ap["tc"],
            "potential": float(pvalue(p["mCurrentPotential"])) if "mCurrentPotential" in p else 1.0,
            "boost": float(pvalue(p["mCurrentProductionBoost"])) if "mCurrentProductionBoost" in p else 1.0,
        }

    for ref, info in actor_recipe.items():
        if not info["active"]:
            continue
        rec = docs.recipes.get(info["recipeKey"])
        if not rec or rec["duration"] <= 0:
            skipped_active += 1
            continue
        cls = info["cls"]
        pot = info["potential"] if info["potential"] and info["potential"] > 0 else 1.0
        boost = info["boost"] if info["boost"] and info["boost"] > 0 else 1.0
        cycles = 60.0 * pot / rec["duration"]
        key = (info["recipeKey"], cls)
        row = recipe_rows.get(key)
        if row is None:
            row = {
                "recipeKey": info["recipeKey"], "recipeName": rec["name"],
                "machineCls": cls, "machineName": docs.class_name(cls),
                "machineIcon": (docs.build_icon(cls) or {}).get("file"),
                "count": 0, "cyclesPerMin": 0.0, "sumPot": 0.0, "boostCount": 0,
                "inputs": collections.defaultdict(float), "outputs": collections.defaultdict(float),
            }
            recipe_rows[key] = row
        row["count"] += 1
        row["cyclesPerMin"] += cycles
        row["sumPot"] += pot
        if boost > 1.0001:
            row["boostCount"] += 1
        for item, amt in rec["ingredients"]:
            v = docs.ui_amount(item, amt) * cycles
            row["inputs"][item] += v
            inputs_total[item] += v
        for item, amt in rec["products"]:
            v = docs.ui_amount(item, amt) * cycles * boost
            row["outputs"][item] += v
            outputs_total[item] += v
        recipe_actor_count += 1

    # Mise en forme des lignes de recettes
    recipe_list = []
    for row in recipe_rows.values():
        recipe_list.append({
            "recipeKey": row["recipeKey"], "recipeName": row["recipeName"],
            "machineCls": row["machineCls"], "machineName": row["machineName"], "machineIcon": row["machineIcon"],
            "count": row["count"], "cyclesPerMin": row["cyclesPerMin"],
            "avgPotential": row["sumPot"] / row["count"], "boostCount": row["boostCount"],
            "inputs": [
                {"key": k, "name": docs.seed_name(k), "amount": v, "unit": docs.unit(k),
                 "form": docs.form_label(k), "icon": (docs.item_icon(k) or {}).get("file")}
                for k, v in sorted(row["inputs"].items(), key=lambda kv: -kv[1])
            ],
            "outputs": [
                {"key": k, "name": docs.seed_name(k), "amount": v, "unit": docs.unit(k),
                 "form": docs.form_label(k), "icon": (docs.item_icon(k) or {}).get("file")}
                for k, v in sorted(row["outputs"].items(), key=lambda kv: -kv[1])
            ],
        })
    recipe_list.sort(key=lambda r: (-r["cyclesPerMin"], r["recipeName"]))
    print(f"[resources] {recipe_actor_count} machines actives, {len(recipe_list)} lignes de recette, "
          f"{len(inputs_total)} ressources consommees, {len(outputs_total)} produites "
          f"(ignorees: {skipped_active})")

    # ------------------------------------------------------------------
    # 2 bis. CONSOMMATION MIN / MAX DE CHAQUE MACHINE (au réglage actuel)
    #   - machines à puissance variable (accélérateur, convertisseur, encodeur quantique) :
    #     recette : (constante + facteur) × horloge^exposant × boost^exposant
    #   - autres machines à recette : puissance nominale × horloge^exposant × boost^exposant
    #   - consommateurs sans recette : puissance nominale (Docs) ou consommation réelle si active
    # ------------------------------------------------------------------
    for ref, a in actors_by_ref.items():
        cls = short_name(a.BaseHeader.ClassName)
        if not keep_actor(a.BaseHeader.ClassName):
            continue
        ap = actor_power.get(ref)
        if ap is None:
            continue
        if "Generator" in cls or "AlienPowerBuilding" in cls or cls == "Build_PowerStorageMk1_C":
            continue
        p = props(a)
        pot = 1.0
        for key in ("mCurrentPotential", "mPendingPotential"):
            if key in p:
                try:
                    v = float(pvalue(p[key]))
                    if v > 0:
                        pot = v
                        break
                except Exception:
                    pass
        boost = 1.0
        for key in ("mCurrentProductionBoost", "mPendingProductionBoost"):
            if key in p:
                try:
                    v = float(pvalue(p[key]))
                    if v > 0:
                        boost = v
                        break
                except Exception:
                    pass
        spec = docs.power_spec(cls)
        ri = actor_recipe.get(ref)
        rec = docs.recipes.get(ri["recipeKey"]) if ri else None
        active = ap["tc"] > 0.1001
        variable = bool(rec and docs.is_variable_power_class(cls)
                        and (rec["var_const"] > 0.0 or abs(rec["var_factor"] - 1.0) > 1e-9))
        if variable:
            clock_factor = pot ** spec["exp"]
            boost_factor = boost ** spec["boost_exp"]
            run_min = rec["var_const"] * clock_factor * boost_factor
            run_max = (rec["var_const"] + rec["var_factor"]) * clock_factor * boost_factor
        elif ri and spec["base"] > 0:
            if active:
                run_min = run_max = ap["tc"]
            else:
                run_min = run_max = spec["base"] * (pot ** spec["exp"]) * (boost ** spec["boost_exp"])
        else:
            if active:
                run_min = run_max = ap["tc"]
            elif spec["base"] > 0:
                run_min = run_max = spec["base"] * (pot ** spec["exp"])
            else:
                run_min = run_max = 0.0
        st = power_stats.get(cls)
        if st is not None and not st["is_generator"]:
            st["sum_min"] += run_min
            st["sum_max"] += run_max
            if variable:
                st["variable_count"] += 1

    for row in power_rows:
        st = power_stats.get(row["cls"], {})
        row["totalInputMin"] = 0.0 if row["isGenerator"] else st.get("sum_min", 0.0)
        row["totalInputMax"] = 0.0 if row["isGenerator"] else st.get("sum_max", 0.0)
        n = row["count"] or 1
        row["avgInputMin"] = row["totalInputMin"] / n
        row["avgInputMax"] = row["totalInputMax"] / n
        row["variable"] = bool(docs.is_variable_power_class(row["cls"]))
        row["variableCount"] = int(st.get("variable_count", 0))

    # Ordre par défaut du tableau : générateurs, puis machines à puissance variable
    # (accélérateur, convertisseur, encodeur quantique), puis le reste par consommation actuelle.
    def _power_row_order(r):
        if r["isGenerator"]:
            return (0, -r["totalOutput"], r["name"].lower())
        if r["variable"]:
            return (1, -r["totalInputMax"], r["name"].lower())
        return (2, -r["totalInput"], r["name"].lower())

    power_rows.sort(key=_power_row_order)

    total_input_min = sum(r["totalInputMin"] for r in power_rows)
    total_input_max = sum(r["totalInputMax"] for r in power_rows)
    variable_rows = [r for r in power_rows if r["variable"] and not r["isGenerator"]]
    accel_rows = [r for r in variable_rows if r["cls"] == "Build_HadronCollider_C"]
    electricity["totalInputMinMW"] = total_input_min
    electricity["totalInputMaxMW"] = total_input_max
    electricity["maxUsagePct"] = (100.0 * total_input_max / total_prod) if total_prod else 0.0
    electricity["variableInputMinMW"] = sum(r["totalInputMin"] for r in variable_rows)
    electricity["variableInputMaxMW"] = sum(r["totalInputMax"] for r in variable_rows)
    electricity["variableCount"] = sum(r["count"] for r in variable_rows)
    electricity["variableActive"] = sum(r["active"] for r in variable_rows)
    electricity["acceleratorInputMinMW"] = sum(r["totalInputMin"] for r in accel_rows)
    electricity["acceleratorInputMaxMW"] = sum(r["totalInputMax"] for r in accel_rows)
    print("[power] consommation en fonctionnement : "
          f"min {total_input_min:.1f} MW, max {total_input_max:.1f} MW "
          f"(variables {electricity['variableInputMinMW']:.1f}–{electricity['variableInputMaxMW']:.1f} MW, "
          f"accélérateurs {electricity['acceleratorInputMinMW']:.1f}–{electricity['acceleratorInputMaxMW']:.1f} MW)")

    # ------------------------------------------------------------------
    # 3. CARBURANTS + EAU DES GENERATEURS ACTIFS
    # ------------------------------------------------------------------
    gen_inputs = collections.defaultdict(float)
    gen_byproducts = collections.defaultdict(float)
    gen_rows = {}
    gen_actor_details = {}

    for ref, a in actors_by_ref.items():
        cls = short_name(a.BaseHeader.ClassName)
        if not ("Generator" in cls or "AlienPowerBuilding" in cls):
            continue
        ap = actor_power.get(ref)
        if ap is None:
            gen_actor_details[ref] = {"cls": cls, "outputMW": 0.0, "active": False}
            continue
        out = ap["output"]
        p = props(a)
        fuel_cls = short_name(refpath(p["mCurrentFuelClass"])) if "mCurrentFuelClass" in p else ""
        gen_actor_details[ref] = {"cls": cls, "outputMW": out, "active": out > 0.0, "fuelKey": fuel_cls,
                                  "fuelName": docs.seed_name(fuel_cls) if fuel_cls else None}
        if out <= 0:
            continue
        water_ratio = GEN_WATER_PER_MW.get(cls, 0.0)
        water = out * water_ratio
        if water > 0:
            gen_inputs["Desc_Water_C"] += water
        fuel_amount = 0.0
        by_key = None
        by_amount = 0.0
        if fuel_cls:
            energy = docs.item_energy(fuel_cls)
            if energy > 0:
                burn = out * 60.0 / energy  # items/min (solide) ou litres/min (fluide)
                if docs.is_fluid(fuel_cls):
                    fuel_amount = burn / 1000.0  # m3/min
                else:
                    fuel_amount = burn
                gen_inputs[fuel_cls] += fuel_amount
                for entry in docs.generator_fuel_table(cls):
                    if entry.get("mFuelClass") == fuel_cls:
                        by_key = entry.get("mByproduct") or None
                        try:
                            by_amount = float(entry.get("mByproductAmount") or 0)
                        except Exception:
                            by_amount = 0.0
                        break
                if by_key and by_amount > 0:
                    gen_byproducts[by_key] += burn * by_amount
        key = (cls, fuel_cls)
        g = gen_rows.get(key)
        if g is None:
            g = {
                "generatorCls": cls, "generatorName": docs.class_name(cls),
                "generatorIcon": (docs.build_icon(cls) or {}).get("file"),
                "fuelKey": fuel_cls, "fuelName": docs.seed_name(fuel_cls) if fuel_cls else None,
                "fuelIcon": (docs.item_icon(fuel_cls) or {}).get("file") if fuel_cls else None,
                "fuelUnit": docs.unit(fuel_cls) if fuel_cls else None,
                "count": 0, "outputMW": 0.0, "fuelPerMin": 0.0, "waterPerMin": 0.0,
                "byproductKey": by_key, "byproductName": docs.seed_name(by_key) if by_key else None,
                "byproductIcon": (docs.item_icon(by_key) or {}).get("file") if by_key else None,
                "byproductUnit": docs.unit(by_key) if by_key else None,
                "byproductPerMin": 0.0,
            }
            gen_rows[key] = g
        g["count"] += 1
        g["outputMW"] += out
        g["fuelPerMin"] += fuel_amount
        g["waterPerMin"] += water
        g["byproductPerMin"] += (burn * by_amount) if (by_key and by_amount > 0) else 0.0

    gen_fuel_list = sorted(gen_rows.values(), key=lambda g: -g["outputMW"])
    print("[generators] carburants/eau :",
          {k: round(v, 2) for k, v in sorted(gen_inputs.items(), key=lambda kv: -kv[1])},
          "sous-produits :", {k: round(v, 2) for k, v in gen_byproducts.items()})

    # ------------------------------------------------------------------
    # 4. TABLE DES RESSOURCES (consommation + production par recettes)
    # ------------------------------------------------------------------
    all_res = set(inputs_total) | set(outputs_total) | set(gen_inputs) | set(gen_byproducts)
    resource_rows = []
    for it in all_res:
        fac = inputs_total.get(it, 0.0)
        gen = gen_inputs.get(it, 0.0)
        total = fac + gen
        produced = outputs_total.get(it, 0.0) + gen_byproducts.get(it, 0.0)
        if total <= 0 and produced <= 0:
            continue
        resource_rows.append({
            "key": it, "name": docs.seed_name(it), "form": docs.item_form(it),
            "formLabel": docs.form_label(it), "unit": docs.unit(it),
            "icon": (docs.item_icon(it) or {}).get("file"),
            "total": total, "factories": fac, "generators": gen,
            "producedByRecipes": outputs_total.get(it, 0.0),
            "producedByGenerators": gen_byproducts.get(it, 0.0),
            "produced": produced,
        })
    resource_rows.sort(key=lambda r: (-r["total"], -r["produced"], r["name"].lower()))

    solid_total = sum(r["total"] for r in resource_rows if r["form"] == "RF_SOLID")
    fluid_total = sum(r["total"] for r in resource_rows if r["form"] != "RF_SOLID")
    resources = {
        "consumption": resource_rows,
        "recipes": recipe_list,
        "generatorFuels": gen_fuel_list,
        "kpis": {
            "resourceCount": sum(1 for r in resource_rows if r["total"] > 0),
            "producedCount": sum(1 for r in resource_rows if r["produced"] > 0),
            "activeRecipeMachines": recipe_actor_count,
            "activeRecipeLines": len(recipe_list),
            "distinctRecipes": len({r["recipeKey"] for r in recipe_list}),
            "solidTotalPerMin": solid_total,
            "fluidTotalPerMin": fluid_total,
            "factoryInputsSolid": sum(v for k, v in inputs_total.items() if docs.item_form(k) == "RF_SOLID"),
            "factoryInputsFluid": sum(v for k, v in inputs_total.items() if docs.item_form(k) != "RF_SOLID"),
            "generatorInputsSolid": sum(v for k, v in gen_inputs.items() if docs.item_form(k) == "RF_SOLID"),
            "generatorInputsFluid": sum(v for k, v in gen_inputs.items() if docs.item_form(k) != "RF_SOLID"),
            "generatorFuelCount": sum(g["count"] for g in gen_fuel_list),
            "generatorWater": sum(g["waterPerMin"] for g in gen_fuel_list),
            "transformMachineTotal": sum(r["count"] for r in power_rows if r["category"] == "production"),
        },
    }
    print(f"[resources] KPI {resources['kpis']}")

    # ------------------------------------------------------------------
    # 5. CARTE : enregistrements, couches, lignes, pôles industriels
    # ------------------------------------------------------------------
    records = read_records(objs)
    print(f"[map] {len(records)} enregistrements de construction")

    # Details par acteur (pour les infobulles de la carte)
    actor_details = {}

    def actor_runtime(a):
        """État de fonctionnement lu dans la sauvegarde : productivité mesurée, arrêt, carburant."""
        out = {}
        try:
            p = props(a)
            if "mProductivityMonitorEnabled" in p and "mLastProductivityMeasurementDuration" in p:
                dur = float(pvalue(p["mLastProductivityMeasurementDuration"]) or 0.0)
                done = float(pvalue(p["mLastProductivityMeasurementProduceDuration"]) or 0.0)
                if dur > 0:
                    out["prod"] = round(100.0 * done / dur, 1)
            if "mTimeSinceStartStopProducing" in p:
                ts = float(pvalue(p["mTimeSinceStartStopProducing"]) or 0.0)
                if ts < 1e30:
                    out["since"] = round(ts, 0)
            if "mCurrentFuelAmount" in p:
                out["fuelLeft"] = round(float(pvalue(p["mCurrentFuelAmount"]) or 0.0), 1)
            if "mHasFuelCached" in p and not pvalue(p["mHasFuelCached"]):
                out["noFuel"] = True
        except Exception:
            pass
        return out

    def detail_for_actor(ref, a):
        d = _detail_base(ref, a)
        d.update(actor_runtime(a))
        return d

    def _detail_base(ref, a):
        cls = short_name(a.BaseHeader.ClassName)
        cp = str(a.BaseHeader.ClassName)
        name = docs.class_name(cls)
        icon = (docs.build_icon(cls) or {}).get("file")
        ap = actor_power.get(ref, {"tc": 0.0, "output": 0.0, "cons_active": False, "gen_active": False})
        is_gen = ("Generator" in cls or "AlienPowerBuilding" in cls)
        if is_gen:
            gd = gen_actor_details.get(ref, {})
            return {
                "name": name, "cls": cls, "icon": icon, "category": "Générateur",
                "type": "generator", "active": bool(gd.get("active", False)),
                "outputMW": float(gd.get("outputMW", 0.0)), "powerMW": 0.0,
                "fuel": gd.get("fuelName"), "recipe": None,
            }
        if cls == "Build_PowerStorageMk1_C":
            p = props(a)
            store = float(pvalue(p["mPowerStore"])) if "mPowerStore" in p else 0.0
            return {
                "name": name, "cls": cls, "icon": icon, "category": "Stockage",
                "type": "storage", "active": store > 0.0, "outputMW": 0.0, "powerMW": 0.0,
                "storageMWh": store, "recipe": None,
            }
        ri = actor_recipe.get(ref)
        cat = MACHINE_SUBCATEGORY.get(cls, "Base & divers")
        if ri:
            active = bool(ri["active"])
            return {
                "name": name, "cls": cls, "icon": icon, "category": cat, "type": "machine",
                "active": active, "recipe": ri["recipeName"], "powerMW": ri["powerMW"],
                "potential": ri["potential"], "boost": ri["boost"], "outputMW": 0.0,
            }
        active = None
        if ref in actor_power:
            active = ap["tc"] > 0.1001
        return {
            "name": name, "cls": cls, "icon": icon, "category": cat, "type": "machine",
            "active": active, "recipe": None, "powerMW": ap["tc"], "outputMW": 0.0,
        }

    for ref, a in actors_by_ref.items():
        cp = str(a.BaseHeader.ClassName)
        if not keep_actor(cp):
            continue
        cls = short_name(cp)
        if classify(cp) == "production" or "Generator" in cls or "AlienPowerBuilding" in cls or cls == "Build_PowerStorageMk1_C":
            actor_details[ref] = detail_for_actor(ref, a)

    layers = {
        "machines": [], "generators": [], "power": [], "logistics": [], "transport": [],
        "decor": [], "foundations": [], "walls": [],
    }
    line_layers = {"belts": [], "pipes": [], "rails": [], "hypertubes": [], "wires": []}
    stable_classes = {"power": set(), "logistics": set(), "transport": set()}
    rich_infos = []
    ref_info = {}  # référence d'acteur -> index (avant compactage) dans rich_infos
    rich_points = collections.defaultdict(list)  # layer -> [(x,y,infoIdx)]
    counts = {"records": len(records), "buildingsFixed": 0, "lifts": 0, "splines": 0, "wires": 0}
    spline_class_counts = collections.Counter()

    # --- donnees 3D (map.v3) : altitude (Z), orientation, emprise, flux par machine ---
    v3 = {
        "machines": [], "generators": [], "power": [], "logistics": [], "transport": [], "foundations": [], "walls": [],
        "lines": {"belts": [], "pipes": [], "rails": [], "hypertubes": [], "wires": []},
        "sizes": [], "items": [],
    }
    size_idx: dict = {}
    item_idx: dict = {}
    footprint_cache: dict = {}

    def size_id(cls, yaw_deg=None):
        """Index dans v3.sizes (emprise X = avant, Y = largeur, Z = hauteur) ; l'orientation est appliquee a l'affichage."""
        if cls not in footprint_cache:
            footprint_cache[cls] = docs.footprint(cls)
        fp = footprint_cache[cls]
        key = cls
        if key not in size_idx:
            w, d, h = fp if fp else (4.0, 4.0, 2.0)
            size_idx[key] = len(v3["sizes"])
            v3["sizes"].append([w, d, h])
        return size_idx[key]

    def item_id(cn):
        if cn not in item_idx:
            item_idx[cn] = len(v3["items"])
            v3["items"].append({
                "n": docs.seed_name(cn), "ic": (docs.item_icon(cn) or {}).get("file"), "u": docs.unit(cn),
                "f": docs.form_label(cn),
            })
        return item_idx[cn]

    def yaw_deg(q):
        f = qrotate(q, (1.0, 0.0, 0.0))
        return int(round(math.degrees(math.atan2(-f[1], f[0])))) % 360

    def machine_io(ref):
        """Flux horaires (par minute) de la machine d'apres sa recette configuree : [[item, debit]...]."""
        ri = actor_recipe.get(ref)
        if not ri:
            return None, None
        rec = docs.recipes.get(ri["recipeKey"])
        if not rec or rec["duration"] <= 0:
            return None, None
        pot = ri["potential"] if ri["potential"] and ri["potential"] > 0 else 1.0
        boost = ri["boost"] if ri["boost"] and ri["boost"] > 0 else 1.0
        cycles = 60.0 * pot / rec["duration"]
        ins = [[item_id(i), round(docs.ui_amount(i, a) * cycles, 3)] for i, a in rec["ingredients"]]
        outs = [[item_id(i), round(docs.ui_amount(i, a) * cycles * boost, 3)] for i, a in rec["products"]]
        return ins, outs

    def r1(v):
        return int(round(v))

    # --- lignes : echantillonnage des splines ---
    def spline_world_polyline(rec, samples=3):
        pts = rec.get("spline") or ()
        if len(pts) < 2:
            return [], []
        q = rec["rot"]
        loc = rec["loc_cm"]
        bez = []
        for ploc, arrive, leave in pts:
            off = qrotate(q, ploc)
            co = (loc[0] + off[0], loc[1] + off[1], loc[2] + off[2])
            arr = qrotate(q, arrive)
            lev = qrotate(q, leave)
            bez.append((co, arr, lev))
        out = [bez[0][0]]
        for (c0, _a0, l0), (c1, a1, _l1) in zip(bez, bez[1:]):
            p0 = c0
            p3 = c1
            p1 = (p0[0] + l0[0] / 3.0, p0[1] + l0[1] / 3.0, p0[2] + l0[2] / 3.0)
            p2 = (p3[0] - a1[0] / 3.0, p3[1] - a1[1] / 3.0, p3[2] - a1[2] / 3.0)
            for i in range(1, samples + 1):
                t = i / samples
                u = 1.0 - t
                b0, b1, b2, b3 = u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t
                out.append((b0 * p0[0] + b1 * p1[0] + b2 * p2[0] + b3 * p3[0],
                            b0 * p0[1] + b1 * p1[1] + b2 * p2[1] + b3 * p3[1],
                            b0 * p0[2] + b1 * p1[2] + b2 * p2[2] + b3 * p3[2]))
        flat = []
        zs = []
        last = None
        for x, y, z in out:
            # Repere de la carte (comme le projet Blender) : X = X_UE, Y = -Y_UE.
            pt = (round(x / 100.0, 1), round(-y / 100.0, 1))
            if pt != last:
                flat.extend(pt)
                zs.append(int(round(z / 100.0)))
                last = pt
        if len(flat) < 4 and len(out) >= 2:
            # tronçon plus court que la précision d'affichage : on conserve ses deux extrémités
            flat = [round(out[0][0] / 100.0, 2), round(-out[0][1] / 100.0, 2),
                    round(out[-1][0] / 100.0, 2), round(-out[-1][1] / 100.0, 2)]
            zs = [int(round(out[0][2] / 100.0)), int(round(out[-1][2] / 100.0))]
        return flat, zs

    for rec in records:
        cp = rec["path"]
        cls = rec["cls"]
        x, y, z = rec["loc_cm"][0] / 100.0, rec["loc_cm"][1] / 100.0, rec["loc_cm"][2] / 100.0
        # La carte géoréférencée et le projet Blender utilisent Y = -Y_UE (miroir de l'axe Y).
        # On stocke donc toutes les positions de la carte dans ce repère.
        my = -y
        kind = spline_kind(cp)
        if kind == "spline":
            counts["splines"] += 1
            spline_class_counts[cls] += 1
            name = cls
            if "ConveyorBelt" in name:
                grp = "belts"
            elif "PipeHyper" in name:
                grp = "hypertubes"
            elif "RailroadTrack" in name:
                grp = "rails"
            else:
                grp = "pipes"
            flat, zs = spline_world_polyline(rec)
            if len(flat) >= 4:
                line_layers[grp].append(flat)
                v3["lines"][grp].append(zs)
            continue
        if kind == "wire":
            counts["wires"] += 1
            w = rec.get("wire")
            if w:
                x1, y1 = r1(w[0][0] / 100.0), r1(-w[0][1] / 100.0)
                x2, y2 = r1(w[1][0] / 100.0), r1(-w[1][1] / 100.0)
                line_layers["wires"].append([x1, y1, x2, y2])
                v3["lines"]["wires"].append([int(round(w[0][2] / 100.0)), int(round(w[1][2] / 100.0))])
            continue
        if kind == "lift":
            counts["lifts"] += 1
            layers["logistics"].append([r1(x), r1(my), 0])  # cls rempli plus bas
            # on stocke la classe via une liste temporaire
            layers["logistics"][-1][2] = cls
            yaw = yaw_deg(rec["rot"])
            v3["logistics"].append([r1(z), yaw, size_id(cls, yaw)])
            continue
        counts["buildingsFixed"] += 1
        cat = classify(cp)
        if cat == "production":
            info = actor_details.get(rec["ref"]) if rec.get("ref") else None
            if info is None:
                ri = actor_recipe.get(rec["ref"], {}) if rec.get("ref") else {}
                info = {
                    "name": docs.class_name(cls),
                    "cls": cls, "icon": (docs.build_icon(cls) or {}).get("file"),
                    "category": MACHINE_SUBCATEGORY.get(cls, "Base & divers"), "type": "machine",
                    "active": ri.get("active"), "recipe": ri.get("recipeName"),
                    "powerMW": ri.get("powerMW", 0.0), "outputMW": 0.0,
                }
            rich_infos.append(info)
            if rec.get("ref"):
                ref_info[rec["ref"]] = len(rich_infos) - 1
            rich_points["machines"].append((r1(x), r1(my), len(rich_infos) - 1))
            yaw = yaw_deg(rec["rot"])
            ins, outs = machine_io(rec.get("ref"))
            if ins is not None:
                info["io"] = [ins, outs]
            v3["machines"].append([r1(z), yaw, size_id(cls, yaw)])
            continue
        if cat == "power":
            is_gen = "Generator" in cls or "AlienPowerBuilding" in cls or cls == "Build_PowerStorageMk1_C"
            if is_gen:
                info = actor_details.get(rec["ref"]) if rec.get("ref") else None
                if info is None:
                    info = {"name": docs.class_name(cls), "cls": cls, "icon": (docs.build_icon(cls) or {}).get("file"),
                            "category": "Stockage" if cls == "Build_PowerStorageMk1_C" else "Générateur",
                            "type": "storage" if cls == "Build_PowerStorageMk1_C" else "generator",
                            "active": False, "outputMW": 0.0, "powerMW": 0.0, "recipe": None}
                rich_infos.append(info)
                if rec.get("ref"):
                    ref_info[rec["ref"]] = len(rich_infos) - 1
                rich_points["generators"].append((r1(x), r1(my), len(rich_infos) - 1))
                yaw = yaw_deg(rec["rot"])
                v3["generators"].append([r1(z), yaw, size_id(cls, yaw)])
            else:
                stable_classes["power"].add(cls)
                layers["power"].append([r1(x), r1(my), cls])
                yaw = yaw_deg(rec["rot"])
                v3["power"].append([r1(z), yaw, size_id(cls, yaw)])
            continue
        if cat == "logistics":
            stable_classes["logistics"].add(cls)
            layers["logistics"].append([r1(x), r1(my), cls])
            yaw = yaw_deg(rec["rot"])
            v3["logistics"].append([r1(z), yaw, size_id(cls, yaw)])
            continue
        if cat == "transport":
            stable_classes["transport"].add(cls)
            layers["transport"].append([r1(x), r1(my), cls])
            yaw = yaw_deg(rec["rot"])
            v3["transport"].append([r1(z), yaw, size_id(cls, yaw)])
            continue
        if cat in ("signs", "decor"):
            layers["decor"].append(r1(x)); layers["decor"].append(r1(my))
            continue
        if cat == "foundations":
            layers[cat].append(r1(x)); layers[cat].append(r1(my))
            yaw = yaw_deg(rec["rot"])
            v3["foundations"].append([r1(x), r1(my), r1(z), size_id(cls), yaw])
            continue
        if cat == "walls":
            layers[cat].append(r1(x)); layers[cat].append(r1(my))
            yaw = yaw_deg(rec["rot"])
            v3["walls"].append([r1(x), r1(my), r1(z), size_id(cls), yaw])
            continue
        # other
        layers["decor"].append(r1(x)); layers["decor"].append(r1(my))

    # Remplace les classes texte des couches "triplets" par un index de classe
    layer_out = {}
    for lname in ("foundations", "walls", "decor"):
        layer_out[lname] = {"coords": layers[lname], "count": len(layers[lname]) // 2}
    for lname in ("power", "logistics", "transport"):
        arr = layers[lname]
        class_list = sorted(stable_classes[lname], key=natural_key)
        cidx = {c: i for i, c in enumerate(class_list)}
        flat = []
        for item in arr:
            if len(item) == 3 and isinstance(item[2], str):
                flat.extend([item[0], item[1], cidx.get(item[2], 0)])
            else:
                flat.extend(item)
        layer_out[lname] = {
            "points": flat, "count": len(arr),
            "classes": [{"cls": c, "name": docs.class_name(c)} for c in class_list],
        }

    for lname in ("machines", "generators"):
        pts = rich_points[lname]
        flat = []
        for x, y, idx in pts:
            flat.extend([x, y, idx])
        layer_out[lname] = {"points": flat, "count": len(pts)}

    # Compactage des infos de carte : on ne garde que celles utilisees + champs utiles
    used_idx = sorted({p[2] for lname in ("machines", "generators") for p in rich_points[lname]})
    remap = {old: new for new, old in enumerate(used_idx)}
    compact_infos = []
    for old in used_idx:
        d = dict(rich_infos[old])
        d.setdefault("potential", 1.0)
        d.setdefault("boost", 1.0)
        compact_infos.append(d)
    for lname in ("machines", "generators"):
        pts = rich_points[lname]
        flat = []
        for x, y, idx in pts:
            flat.extend([x, y, remap[idx]])
        layer_out[lname]["points"] = flat
    ref_info = {r: remap[i] for r, i in ref_info.items() if i in remap}
    map_infos = compact_infos

    # Pôles industriels : composantes connexes sur grille 160 m (machines + generateurs)
    clusters = []
    try:
        cl_points = []  # (x, y, kind, info)
        for x, y, idx in rich_points["machines"]:
            info = rich_infos[idx]
            if info.get("category") in ("Transformation", "Extraction"):
                cl_points.append((x, y, "machine", info))
        for x, y, idx in rich_points["generators"]:
            info = rich_infos[idx]
            if info.get("type") == "generator":
                cl_points.append((x, y, "generator", info))
        cell = 100
        grid = collections.defaultdict(list)
        for i, (x, y, _k, _inf) in enumerate(cl_points):
            grid[(math.floor(x / cell), math.floor(y / cell))].append(i)
        seen = set()
        comps = []
        for start_cell in list(grid):
            if start_cell in seen:
                continue
            stack = [start_cell]
            seen.add(start_cell)
            members = []
            while stack:
                cx, cy = stack.pop()
                members.extend(grid[(cx, cy)])
                for dx in (-1, 0, 1):
                    for dy in (-1, 0, 1):
                        nc = (cx + dx, cy + dy)
                        if nc in grid and nc not in seen:
                            seen.add(nc)
                            stack.append(nc)
            if len(members) >= 10:
                comps.append(members)
        comps.sort(key=len, reverse=True)
        overall_cx = sum(p[0] for p in cl_points) / max(1, len(cl_points))
        overall_cy = sum(p[1] for p in cl_points) / max(1, len(cl_points))
        for ci, members in enumerate(comps[:8]):
            xs = [cl_points[i][0] for i in members]
            ys = [cl_points[i][1] for i in members]
            cx, cy = sum(xs) / len(xs), sum(ys) / len(ys)
            n_gen = sum(1 for i in members if cl_points[i][2] == "generator")
            n_mach = len(members) - n_gen
            top = collections.Counter()
            for i in members:
                inf = cl_points[i][3]
                top[inf["name"]] += 1
            out_mw = sum(cl_points[i][3].get("outputMW", 0.0) for i in members if cl_points[i][2] == "generator")
            pwr_mw = sum(cl_points[i][3].get("powerMW", 0.0) for i in members if cl_points[i][2] == "machine")
            if ci < len(CLUSTER_NAMES):
                cname = CLUSTER_NAMES[ci]
            else:
                # nom compassé par rapport au centre de gravité de l'usine
                dx, dy = cx - overall_cx, cy - overall_cy
                ns = "Nord" if dy > 250 else ("Sud" if dy < -250 else "")
                ew = "Est" if dx > 250 else ("Ouest" if dx < -250 else "")
                if ns and ew:
                    cname = f"Pôle {ns}-{ew} {ci + 1}"
                elif ns:
                    cname = f"Pôle {ns} {ci + 1}"
                elif ew:
                    cname = f"Pôle {ew} {ci + 1}"
                else:
                    cname = f"Pôle central {ci + 1}"
            clusters.append({
                "name": cname, "x": round(cx), "y": round(cy), "count": len(members),
                "machines": n_mach, "generators": n_gen,
                "outputMW": round(out_mw, 1), "powerMW": round(pwr_mw, 1),
                "bbox": [round(min(xs)), round(min(ys)), round(max(xs)), round(max(ys))],
                "top": [{"name": n, "count": c} for n, c in top.most_common(4)],
            })
        print("[map] pôles :", [(c["name"], c["count"], c["machines"], c["generators"]) for c in clusters])
    except Exception as exc:  # pragma: no cover
        print("[map] pôles indisponibles :", exc)

    lines_out = {}
    for grp, arr in line_layers.items():
        lines_out[grp] = {"count": len(arr), "paths": arr}
    print("[map] couches :", {k: v["count"] for k, v in layer_out.items()},
          "| lignes :", {k: v["count"] for k, v in lines_out.items()},
          "| compteurs :", counts)

    # ------------------------------------------------------------------
    # 6. ICONES : manifeste + extraction eventuelle
    # ------------------------------------------------------------------
    icon_manifest = {}
    for r in resource_rows:
        if r.get("icon"):
            ic = None
            for source in (docs.item_icon(r["key"]),):
                if source:
                    ic = source
            if ic:
                icon_manifest[ic["file"]] = ic["path"]
    for r in recipe_list:
        if r.get("machineIcon"):
            ic = docs.build_icon(r["machineCls"])
            if ic:
                icon_manifest[ic["file"]] = ic["path"]
        for sub in ("inputs", "outputs"):
            for it in r[sub]:
                if it.get("icon") and it["key"] in docs.E:
                    ic = docs.item_icon(it["key"])
                    if ic:
                        icon_manifest[ic["file"]] = ic["path"]
    for r in power_rows:
        if r.get("cls") in docs.E or docs.build_icon(r["cls"]):
            ic = docs.build_icon(r["cls"])
            if ic:
                icon_manifest[ic["file"]] = ic["path"]
    for r in resource_rows:
        if r.get("icon"):
            ic = docs.item_icon(r["key"])
            if ic:
                icon_manifest[ic["file"]] = ic["path"]
    for g in gen_fuel_list:
        for k, fld in (("fuelKey", "fuelIcon"), ("byproductKey", "byproductIcon")):
            if g.get(k):
                ic = docs.item_icon(g[k])
                if ic:
                    icon_manifest[ic["file"]] = ic["path"]
    for inf in map_infos:
        if inf.get("icon"):
            ic = docs.build_icon(inf["cls"])
            if ic:
                icon_manifest[ic["file"]] = ic["path"]

    icons_dir = ROOT / "assets" / "img" / "icons"
    icons_dir.mkdir(parents=True, exist_ok=True)
    (ROOT / "data").mkdir(exist_ok=True)
    (ROOT / "data" / "icon_manifest.json").write_text(
        json.dumps(icon_manifest, ensure_ascii=False, indent=1), encoding="utf-8")
    if extractor:
        missing = [f for f in icon_manifest if not (icons_dir / f).exists() or (icons_dir / f).stat().st_size == 0]
        if missing:
            list_file = ROOT / "data" / "_icons_to_extract.txt"
            list_file.write_text("\n".join(icon_manifest[f] for f in sorted(missing)), encoding="utf-8")
            print(f"[icons] extraction de {len(missing)} icones via {extractor} ...")
            subprocess.run([extractor, "texlist", str(icons_dir), str(list_file), "128"], check=False,
                           cwd=str(Path(extractor).resolve().parent))
        else:
            print("[icons] toutes les icones sont deja presentes")
    have_icons = {p.name for p in icons_dir.glob("*.png")}
    miss = sorted(f for f in icon_manifest if f not in have_icons)
    if miss:
        print(f"[icons] {len(miss)} icones manquantes (re-lancer avec --extractor) : {miss[:8]}...")
    else:
        print(f"[icons] {len(icon_manifest)} icones presentes dans assets/img/icons")

    # ------------------------------------------------------------------
    # 7. SYNTHESE + ECRITURE
    # ------------------------------------------------------------------
    active_machines = sum(r["active"] for r in power_rows if not r["isGenerator"])
    consumer_count_total = sum(r["count"] for r in power_rows if not r["isGenerator"])
    generator_count_total = sum(r["count"] for r in power_rows if r["isGenerator"])
    generator_active_total = sum(r["active"] for r in power_rows if r["isGenerator"])

    by_cat = {
        "foundations": layer_out["foundations"]["count"],
        "walls": layer_out["walls"]["count"],
        "decor": layer_out["decor"]["count"],
        "power": layer_out["power"]["count"],
        "logistics": layer_out["logistics"]["count"],
        "transport": layer_out["transport"]["count"],
        "machines": layer_out["machines"]["count"],
        "generators": layer_out["generators"]["count"],
    }

    # ------------------------------------------------------------------
    # 6. ANALYSES : circuits électriques, trains, drones
    # ------------------------------------------------------------------
    circuit_list = []
    for o in objs:
        if short_name(o.BaseHeader.ClassName) != "FGPowerCircuit":
            continue
        p = props(o)
        cid = int(pvalue(p["mCircuitID"])) if "mCircuitID" in p else len(circuit_list) + 1
        prod = cons = 0.0
        n = gens = batt = 0
        top = collections.Counter()
        for e in (p["mComponents"].Value.Values if "mComponents" in p else ()):
            owner = str(getattr(e, "PathName", "")).rsplit(".", 1)[0]
            ap = actor_power.get(owner)
            if not ap:
                continue
            n += 1
            prod += ap["output"]
            cons += ap["tc"]
            a = actors_by_ref.get(owner)
            if a is None:
                continue
            c = short_name(a.BaseHeader.ClassName)
            if ap["output"] > 0:
                gens += 1
            if c == "Build_PowerStorageMk1_C":
                buff = 1
                batt += buff
            if ap["tc"] > 0.1:
                top[c] += ap["tc"]
        circuit_list.append({
            "id": cid, "n": n, "prodMW": round(prod, 1), "consMW": round(cons, 1), "gens": gens, "batt": batt,
            "top": [{"cls": c, "name": docs.class_name(c), "mw": round(v, 1)} for c, v in top.most_common(3)],
        })
    circuit_list.sort(key=lambda c: -c["consMW"])
    electricity["circuitList"] = circuit_list

    def text_of(v):
        for attr in ("string", "Text", "text", "SourceString", "source_string", "CultureInvariantString"):
            if hasattr(v, attr):
                x = getattr(v, attr)
                if callable(x):
                    try:
                        x = x()
                    except Exception:
                        continue
                return str(x).strip('"')
        return str(v).strip('"')

    def actor_xy(ref):
        a = actors_by_ref.get(ref)
        if a is None:
            return None
        try:
            t = a.Header.Transform.Translation
            return [int(round(float(t.X) / 100.0)), int(round(-float(t.Y) / 100.0)), int(round(float(t.Z) / 100.0))]
        except Exception:
            return None

    stations = {}
    for o in objs:
        if short_name(o.BaseHeader.ClassName) != "FGTrainStationIdentifier":
            continue
        p = props(o)
        ref = refpath(p["mStation"]) if "mStation" in p else ""
        stations[str(o.BaseHeader.Reference.PathName)] = {
            "name": text_of(pvalue(p["mStationName"])) if "mStationName" in p else "Gare",
            "pos": actor_xy(ref) if ref else None,
        }

    timetables = {}
    for o in objs:
        if short_name(o.BaseHeader.ClassName) != "FGRailroadTimeTable":
            continue
        p = props(o)
        stops = []
        for entry in (p["mStops"].Value.Values if "mStops" in p else ()):
            refs = [q.Value for q in entry.Data if hasattr(q.Value, "PathName")]
            if refs:
                stops.append(str(refs[0].PathName))
        timetables[str(o.BaseHeader.Reference.PathName)] = {"stops": stops, "trains": 0, "pos": None}

    locos = wagons = signals = self_driving = 0
    for o in objs:
        cn = short_name(o.BaseHeader.ClassName)
        if cn == "BP_Locomotive_C":
            locos += 1
        elif cn == "BP_FreightWagon_C":
            wagons += 1
        elif "Signal" in cn and cn.startswith("Build_"):
            signals += 1
    for o in objs:
        if short_name(o.BaseHeader.ClassName) != "BP_Train_C":
            continue
        p = props(o)
        tt = timetables.get(refpath(p["TimeTable"]) if "TimeTable" in p else "")
        if tt is None:
            continue
        tt["trains"] += 1
        fv = actor_xy(refpath(p["FirstVehicle"])) if "FirstVehicle" in p else None
        if fv:
            tt.setdefault("trains_pos", []).append(fv)
            if tt["pos"] is None:
                tt["pos"] = fv
        if "mIsSelfDrivingEnabled" in p and pvalue(p["mIsSelfDrivingEnabled"]):
            self_driving += 1
    lines = []
    for i, tt in enumerate(timetables.values()):
        names = [stations.get(sd, {}).get("name", "?") for sd in tt["stops"]]
        lines.append({
            "name": "Ligne " + str(i + 1), "stops": names, "trains": tt["trains"], "pos": tt["pos"],
            "positions": [stations[sd]["pos"] for sd in tt["stops"] if sd in stations and stations[sd]["pos"]],
            "trains_pos": tt.get("trains_pos", []),
        })

    drone_infos = {}
    for o in objs:
        if short_name(o.BaseHeader.ClassName) != "FGDroneStationInfo":
            continue
        p = props(o)
        st_ref = refpath(p["mStation"]) if "mStation" in p else ""
        trips = len(p["mLatestDroneTrips"].Value.Values) if "mLatestDroneTrips" in p and hasattr(p["mLatestDroneTrips"].Value, "Values") else 0
        drone_infos[str(o.BaseHeader.Reference.PathName)] = {
            "tag": text_of(pvalue(p["mBuildingTag"])) if "mBuildingTag" in p else "?",
            "pos": actor_xy(st_ref) if st_ref else None,
            "paired": refpath(p["mPairedStation"]) if "mPairedStation" in p else "",
            "trips": trips,
            "fuel": (docs.seed_name(short_name(refpath(p["mLastInsertedFuelType"]))) if "mLastInsertedFuelType" in p and refpath(p["mLastInsertedFuelType"]) else None),
        }
    drones = []
    seen_pairs = set()
    for key, di in drone_infos.items():
        other = drone_infos.get(di["paired"])
        if not other:
            drones.append({"a": di["tag"], "b": None, "pos": di["pos"], "pos2": None, "trips": di["trips"], "fuel": di["fuel"]})
            continue
        pair = tuple(sorted([key, di["paired"]]))
        if pair in seen_pairs:
            continue
        seen_pairs.add(pair)
        drones.append({"a": di["tag"], "b": other["tag"], "pos": di["pos"], "pos2": other["pos"], "trips": di["trips"], "fuel": di["fuel"]})
    logistics = {
        "stations": [{"name": v["name"], "pos": v["pos"]} for v in stations.values()],
        "lines": lines, "locomotives": locos, "wagons": wagons, "signals": signals, "selfDriving": self_driving,
        "drones": drones, "droneStations": len(drone_infos),
    }


    # ------------------------------------------------------------------
    # 8. RESEAU PHYSIQUE : connexions réelles entre bâtiments (tapis, lifts, tuyaux)
    # ------------------------------------------------------------------
    PASSIVE_RX = re.compile(r"Conveyor(Belt|Lift|Pole|Ceiling|Wall|Floor|AttachmentSupport|Support)|Pipeline(Support|FloorHole|WallHole|Wall|Pillar|Pump|MK\d|_NoIndicator)")
    JUNCTION_RX = re.compile(r"Conveyor(Splitter|Merger|AttachmentSplitter|AttachmentMerger)|PipelineJunction|PipelinePump|Valve")
    comp_kind = {}   # composant -> (propriétaire, "in" | "out" | "any")
    comp_links = []
    chain_of = {}    # tapis -> chaîne de convoyage
    port_total = collections.defaultdict(lambda: [0, 0, 0, 0])  # propriétaire -> [entrées, entrées reliées, sorties, sorties reliées]
    pipe_net = {}    # composant de tuyau -> identifiant de réseau
    for o in objs:
        cn = short_name(o.BaseHeader.ClassName)
        if cn in ("FGFactoryConnectionComponent", "FGPipeConnectionComponent"):
            ref = str(o.BaseHeader.Reference.PathName)
            owner = ref.rsplit(".", 1)[0]
            port = ref.rsplit(".", 1)[1]
            kind = "in" if port.startswith("Input") else "out" if port.startswith("Output") else "any"
            comp_kind[ref] = (owner, kind)
            if cn == "FGFactoryConnectionComponent":
                t = port_total[owner]
                if kind == "in":
                    t[0] += 1
                elif kind == "out":
                    t[2] += 1
        elif cn.startswith("Build_ConveyorBelt"):
            p = props(o)
            if "mConveyorChainActor" in p:
                ch = refpath(p["mConveyorChainActor"])
                if ch:
                    chain_of[str(o.BaseHeader.Reference.PathName)] = ch
    linked = set()
    for o in objs:
        cn = short_name(o.BaseHeader.ClassName)
        if cn not in ("FGFactoryConnectionComponent", "FGPipeConnectionComponent"):
            continue
        p = props(o)
        ref = str(o.BaseHeader.Reference.PathName)
        if cn == "FGPipeConnectionComponent" and "mPipeNetworkID" in p:
            pipe_net[ref] = int(pvalue(p["mPipeNetworkID"]) or 0)
        if "mConnectedComponent" not in p:
            continue
        other = str(getattr(pvalue(p["mConnectedComponent"]), "PathName", "") or "")
        if other and other in comp_kind and cn == "FGFactoryConnectionComponent":
            if ref < other:
                comp_links.append((ref, other))
            linked.add(ref); linked.add(other)
    for ref in linked:
        owner, kind = comp_kind[ref]
        t = port_total[owner]
        if kind == "in":
            t[1] += 1
        elif kind == "out":
            t[3] += 1

    comp_owner = {c: k[0] for c, k in comp_kind.items()}

    def is_passive(owner):
        a = actors_by_ref.get(owner)
        cn = short_name(a.BaseHeader.ClassName) if a else ""
        return bool(PASSIVE_RX.search(cn)) and not JUNCTION_RX.search(cn)

    # Graphe des composants : liens directs + liens virtuels entre les bouts extérieurs d'une même chaîne
    nb = collections.defaultdict(set)
    chain_ends = collections.defaultdict(set)
    for a, b in comp_links:
        oa, ob = comp_owner[a], comp_owner[b]
        ca, cb = chain_of.get(oa), chain_of.get(ob)
        if ca and ca == cb:
            continue
        if ca:
            chain_ends[ca].add(a)
        else:
            nb[a].add(b); nb[b].add(a)
        if cb:
            chain_ends[cb].add(b)
        else:
            nb[b].add(a); nb[a].add(b)
    for es in chain_ends.values():
        es = list(es)
        for i, a in enumerate(es):
            for b in es[i + 1:]:
                nb[a].add(b); nb[b].add(a)

    def dir_of(ca, cb):
        _, ka = comp_kind[ca]; _, kb = comp_kind[cb]
        if ka == "out" and kb != "out":
            return 1
        if kb == "out" and ka != "out":
            return -1
        if kb == "in" and ka != "in":
            return 1
        if ka == "in" and kb != "in":
            return -1
        return 0

    # Extrémités mortes : un bâtiment relié à un support / bout de tapis sans autre connexion
    dead = []
    for c, ns in nb.items():
        if len(ns) == 1 and is_passive(comp_owner[c]):
            oc = comp_owner[c]
            # un ascenseur dont une extrémité n'est pas reliée dans la sauvegarde continue presque toujours vers un autre étage
            if "ConveyorLift" in (short_name(actors_by_ref[oc].BaseHeader.ClassName) if oc in actors_by_ref else ""):
                continue
            other = next(iter(ns))
            oo = comp_owner[other]
            if not is_passive(oo):
                pos = actor_xy(comp_owner[c])
                if pos:
                    # côté 1 = la liaison part d'un port de sortie du bâtiment ; 0 = elle arrive sur une entrée (inoffensif)
                    dead.append([oo, pos[0], pos[1], 1 if comp_kind[other][1] == "out" else 0])

    # Réduction : les nœuds passifs n'ayant que deux liens (bouts de tapis, supports, pompes) sont traversés
    processed = set()
    queue = [c for c, ns in nb.items() if len(ns) == 2 and is_passive(comp_owner[c])]
    while queue:
        c = queue.pop()
        if c in processed or len(nb.get(c, ())) != 2:
            continue
        processed.add(c)
        a, b = tuple(nb[c])
        nb[a].discard(c); nb[b].discard(c)
        nb[a].add(b); nb[b].add(a)
        for x in (a, b):
            if is_passive(comp_owner[x]) and len(nb[x]) <= 2 and x not in processed:
                queue.append(x)

    node_idx = {}
    nodes = []
    cls_list = []

    def node_id(owner):
        if owner in node_idx:
            return node_idx[owner]
        a = actors_by_ref.get(owner)
        cls = short_name(a.BaseHeader.ClassName) if a else "?"
        pos = actor_xy(owner) or [0, 0, 0]
        if cls not in cls_list:
            cls_list.append(cls)
        node_idx[owner] = len(nodes)
        nodes.append([pos[0], pos[1], pos[2], cls_list.index(cls), ref_info.get(owner, -1)])
        return node_idx[owner]

    edge_dir = {}
    for a, ns in nb.items():
        oa = comp_owner[a]
        if is_passive(oa):
            continue
        for b in ns:
            ob = comp_owner[b]
            if not (a < b) or is_passive(ob):
                continue
            ia, ib = node_id(oa), node_id(ob)
            if ia == ib:
                continue
            d = dir_of(a, b)
            key = (ia, ib)
            # une liaison garde son orientation si elle est déjà connue ; sinon on retient la première orientation sûre
            if key not in edge_dir or (edge_dir[key] == 0 and d != 0):
                edge_dir[key] = d
    final_edges = [[ia, ib, d] for (ia, ib), d in edge_dir.items()]
    # ports par nœud : [entrées, entrées reliées, sorties, sorties reliées]
    ports = [port_total.get(owner, [0, 0, 0, 0]) for owner in node_idx]
    dead_out = [[node_id(o), x, y, side] for o, x, y, side in dead]
    nets = collections.defaultdict(set)
    for c, nid in pipe_net.items():
        owner = comp_owner[c]
        if owner in actors_by_ref and not is_passive(owner):
            nets[nid].add(node_id(owner))
    pipe_list = [sorted(v) for v in nets.values() if len(v) > 1]
    net_data = {"n": nodes, "e": final_edges, "c": cls_list, "dead": dead_out, "ports": ports, "pipes": pipe_list}
    print(f"[reseau] {len(nodes)} bâtiments reliés, {len(final_edges)} liaisons de tapis, {len(pipe_list)} réseaux de tuyaux, {len(dead_out)} extrémités sans destination")

    # ------------------------------------------------------------------
    # 7. INVENTAIRE GLOBAL : contenus des conteneurs, citernes, wagons, drones, machines
    # ------------------------------------------------------------------
    def struct_desc(st):
        """Classe d'item (Desc_...) référencée par une structure d'inventaire ou de fluide."""
        st = pvalue(st)
        try:
            d0 = getattr(st, "Data", None)
            if d0 is not None and hasattr(d0, "ItemClass"):
                return short_name(str(getattr(d0.ItemClass, "PathName", "") or ""))
        except Exception:
            pass
        try:
            for q in st.Data:
                v = q.Value
                for d in (v, getattr(v, "Data", None)):
                    if d is None:
                        continue
                    pth = str(getattr(d, "PathName", "") or "")
                    if "Desc_" in pth:
                        return short_name(pth)
                    ic = getattr(d, "ItemClass", None)
                    pth = str(getattr(ic, "PathName", "") or "")
                    if "Desc_" in pth:
                        return short_name(pth)
        except Exception:
            pass
        return None

    def struct_amount(st, cn):
        st = pvalue(st)
        try:
            for q in st.Data:
                if q.Name.toString() in ("mAmount", "Amount", "mFluidAmount", "NumItems"):
                    v = float(pvalue(q) or 0.0)
                    if q.Name.toString() == "mFluidAmount":
                        return docs.ui_amount(cn, v)
                    return v
        except Exception:
            pass
        return 0.0

    def read_inventory(ref, stats=None):
        comp = all_objs_by_ref.get(ref)
        if comp is None:
            return []
        p = props(comp)
        out = []
        if "mInventoryStacks" in p:
            try:
                total = 0
                for e in p["mInventoryStacks"].Value.Values:
                    total += 1
                    f = struct_fields(e)
                    item = f.get("Item")
                    if item is None:
                        continue
                    cn = struct_desc(item)
                    if not cn:
                        continue
                    n = f.get("NumItems")
                    amount = float(pvalue(n) or 0.0) if n is not None else struct_amount(item, cn)
                    if docs.is_fluid(cn):
                        amount = docs.ui_amount(cn, amount)  # litres -> m3
                    if amount > 0:
                        out.append([item_id(cn), round(amount, 1)])
                if stats is not None:
                    stats[0] += len(out)
                    stats[1] += total
            except Exception:
                pass
        return out

    def read_fluid_box(p):
        if "mFluidBox" not in p:
            return []
        st = pvalue(p["mFluidBox"])
        cn = struct_desc(st)
        if not cn:
            return []
        amount = struct_amount(st, cn)
        return [[item_id(cn), round(amount, 1)]] if amount > 0 else []

    INVENTORY_KINDS = [
        ("container", re.compile(r"Build_(Industrial)?StorageContainer|Build_StorageIntegrated|Build_CentralStorage")),
        ("tank", re.compile(r"Build_(IndustrialFluidTank|PipeStorageTank|Build_FluidTank)")),
        ("wagon", re.compile(r"BP_FreightWagon|BP_FreightWagonLiquid|BP_FreightWagonGas")),
        ("drone", re.compile(r"Build_DroneStation")),
        ("station", re.compile(r"Build_TrainDockingStation|Build_TruckStation")),
        ("vehicle", re.compile(r"BP_Truck|BP_Explorer|BP_Cyberwagon|BP_WheeledVehicle")),
        ("generator", re.compile(r"Build_Generator|Build_AlienPowerBuilding")),
        ("machine", None),
    ]
    inventories = []
    inv_kind_counts = collections.Counter()
    for ref, a in actors_by_ref.items():
        cls = short_name(a.BaseHeader.ClassName)
        p = props(a)
        kind = None
        for k, rx in INVENTORY_KINDS:
            if rx is not None and rx.search(cls):
                kind = k
                break
        if kind is None and (cls.startswith("Build_") and ("mInputInventory" in p or "mOutputInventory" in p)):
            kind = "machine"
        if kind is None:
            continue
        stacks = []
        st_stats = [0, 0]
        if kind == "tank":
            stacks = read_fluid_box(p)
        elif kind == "generator":
            stacks = read_inventory(refpath(p["mFuelInventory"])) if "mFuelInventory" in p else []
        elif kind == "drone":
            stacks = read_inventory(refpath(p["mInputInventory"])) + read_inventory(refpath(p["mOutputInventory"]))
        elif kind == "machine":
            stacks = read_inventory(refpath(p.get("mInputInventory"))) + read_inventory(refpath(p.get("mOutputInventory")))
        else:
            if "mStorageInventory" in p:
                stacks = read_inventory(refpath(p["mStorageInventory"]), st_stats)
        no_free_slot = 1 if (st_stats[1] > 0 and st_stats[0] >= st_stats[1] and stacks) else 0
        # agrégation par item
        agg = collections.defaultdict(float)
        for i, v in stacks:
            agg[i] += v
        pos = actor_xy(ref)
        if pos is None:
            continue
        if not agg and kind not in ("container", "tank"):
            continue
        inv_kind_counts[kind] += 1
        inventories.append([kind, cls, pos[0], pos[1], pos[2], sorted(agg.items()), no_free_slot])
    inventory = {"kinds": {k: inv_kind_counts.get(k, 0) for k, _ in INVENTORY_KINDS}, "entries": inventories}
    print(f"[inventaire] {len(inventories)} emplacements de stockage, {sum(1 for e in inventories if e[5])} non vides, {len(set(i for e in inventories for i, _ in e[5]))} items distincts")

    print(f"[analyse] {len(circuit_list)} circuits, {len(lines)} horaires de train ({locos} locomotives, {wagons} wagons), {len(drones)} liaisons de drones")

    # Toutes les recettes des Docs (pour le planificateur) : machines possibles, durée, ingrédients, produits, puissance
    all_recipes = []
    for r in docs.recipes.values():
        if r["duration"] <= 0 or not r["products"]:
            continue
        built = [b for b in r["built"] if b in docs.E] or r["built"]
        if not built:
            continue
        spec = docs.power_spec(built[0])
        all_recipes.append({
            "key": r["key"], "name": r["name"], "duration": round(r["duration"], 4), "machineCls": built[0], "machineName": docs.class_name(built[0]),
            "machineIcon": (docs.build_icon(built[0]) or {}).get("file"), "powerMW": spec.get("base") or 0.0, "var": docs.is_variable_power_class(built[0]),
            "in": [[item_id(i), docs.ui_amount(i, a)] for i, a in r["ingredients"]],
            "out": [[item_id(i), docs.ui_amount(i, a)] for i, a in r["products"]],
        })
    print(f"[recettes] {len(all_recipes)} recettes des Docs")
    data = {
        "meta": meta,
        "summary": {
            "productionMW": total_prod,
            "consumptionMW": total_cons,
            "balanceMW": total_prod - total_cons,
            "usagePct": electricity["usagePct"],
            "inputMinMW": total_input_min,
            "inputMaxMW": total_input_max,
            "maxUsagePct": electricity["maxUsagePct"],
            "variableInputMinMW": electricity["variableInputMinMW"],
            "variableInputMaxMW": electricity["variableInputMaxMW"],
            "acceleratorInputMinMW": electricity["acceleratorInputMinMW"],
            "acceleratorInputMaxMW": electricity["acceleratorInputMaxMW"],
            "generatorCount": generator_count_total,
            "generatorActive": generator_active_total,
            "consumerCount": consumer_count_total,
            "consumerActive": active_machines,
            "batteryMWh": battery_stored,
            "batteryCapacityMWh": battery_capacity,
            "batteryCount": battery_count,
            "batteryChargePct": electricity["battery"]["chargePct"],
            "circuits": circuits,
            "wires": wire_count,
            "records": counts["records"],
            "fixedBuildings": counts["buildingsFixed"],
            "lifts": counts["lifts"],
            "splines": counts["splines"],
            "powerWires": counts["wires"],
            "mapPoints": sum(by_cat.values()),
            "byCategory": by_cat,
            "resourcesConsumed": resources["kpis"]["resourceCount"],
            "activeRecipeMachines": recipe_actor_count,
            "activeRecipeLines": len(recipe_list),
            "distinctRecipes": resources["kpis"]["distinctRecipes"],
            "transformTotal": resources["kpis"]["transformMachineTotal"],
            "generatorWaterM3": resources["kpis"]["generatorWater"],
        },
        "electricity": electricity,
        "resources": resources,
        "map": {
            "image": "assets/img/carte_monde.jpg",
            "imageWidth": 2572,
            "imageHeight": 2044,
            "extent": [-4230.393568663465, 5189.556431336535, -4442.0810549318985, 3044.068945068102],
            "note": "Fond de carte du jeu géoréférencé (7,325 m/px, capture 1286 × 1022). Coordonnées dans le repère de la carte et du projet Blender : X = X_UE, Y = -Y_UE (nord = +Y, en haut).",
            "layers": layer_out,
            "infos": map_infos,
            "lines": lines_out,
            "v3": v3,
            "clusters": clusters,
            "counts": counts,
            "splineClasses": [
                {"cls": c, "name": docs.seed_name(c) if c in docs.E else pretty_class(c), "count": n}
                for c, n in sorted(spline_class_counts.items(), key=lambda kv: -kv[1])
            ],
        },
        "categories": {"labels": CATEGORY_LABELS, "colors": CATEGORY_COLORS},
        "logistics": logistics,
        "allRecipes": all_recipes,
        "inventory": inventory,
        "network": net_data,
    }

    strip_missing_icons(data, have_icons)
    out_root = Path(out_dir) if out_dir else (ROOT / "assets" / "data")
    out_root.mkdir(parents=True, exist_ok=True)
    out_js = out_root / "dashboard-data.js"
    out_json = out_root / "dashboard-data.json"
    payload = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    out_json.write_text(payload, encoding="utf-8")
    out_js.write_text("window.DASHBOARD_DATA = " + payload.replace("</", "<\\/") + ";\n", encoding="utf-8")
    try:
        shown = out_js.relative_to(ROOT)
    except ValueError:
        shown = out_js
    print(f"[ok] {shown} ({out_js.stat().st_size/1024/1024:.2f} Mo) en {time.time()-t0:.1f} s")
    return data


def main(argv=None):
    ap = argparse.ArgumentParser(description="Extrait les donnees du dashboard Satisfactory.")
    ap.add_argument("--save", default=str(DEFAULT_SAVE), help="sauvegarde .sav")
    ap.add_argument("--docs", default=str(DEFAULT_DOCS), help="dossier Docs du jeu")
    ap.add_argument("--extractor", default=None, help="executable extract_tool.exe pour extraire les icones manquantes")
    ap.add_argument("--source-name", default=None, help="nom affiche de la sauvegarde source (si le fichier est stocke sous un autre nom)")
    ap.add_argument("--out-dir", default=None, help="dossier de sortie pour dashboard-data.js/.json (defaut : assets/data)")
    ns = ap.parse_args(argv)
    generated_at = _dt.datetime.now().astimezone().isoformat(timespec="seconds")
    build_dashboard(Path(ns.save), Path(ns.docs), generated_at, ns.extractor, source_name=ns.source_name,
                    out_dir=Path(ns.out_dir) if ns.out_dir else None)


if __name__ == "__main__":
    main()
