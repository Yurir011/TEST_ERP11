"""기존 회로부품 자재를 표준 칸(BOM 엑셀 표와 같은 틀)으로 옮긴다.

옮기는 규칙: 중분류(CAPACITOR-콘덴서 / RESISTER-저항)로 Item 을 정하고, 소분류 → 패키지, 4단계 → Tolerance, 5단계 → 제조사,
품명 → Value(캡·저항·IND) 또는 파트명(그 밖)으로 넣는다. 저항 값은 `4K7`·`750옴` 처럼 제각각인 표기를 `4.7KΩ`·`750Ω` 으로 통일한다.
품목 코드·입출고 기록·재고 개수는 바뀌지 않는다. Item 을 정하지 못한 자재는 건드리지 않고 "확인 필요" 로만 알려 준다.

사용법 (backend 폴더에서)
  venv\\Scripts\\python.exe -m app.scripts.restructure_materials                 # 미리보기만 (DB 를 바꾸지 않는다) → restructure_preview.csv
  venv\\Scripts\\python.exe -m app.scripts.backup_db                             # 적용 전에 백업
  venv\\Scripts\\python.exe -m app.scripts.restructure_materials --apply --yes   # 실제로 옮긴다 (한 번에 전부 성공하거나 전부 취소)
"""
import argparse
import csv
import sys
from pathlib import Path

from app.database import SessionLocal
from app.logging_config import get_logger, setup_logging
from app.models.material import Material
from app.services.material_spec import derive_name_levels, spec_from_legacy, spec_problem

logger = get_logger("MaterialRestructure")

SPEC_FIELDS = ("item", "part_name", "cap_type", "voltage", "value", "package", "tolerance", "maker")
HEAD = ["코드", "상태", "예전 품명", "예전 분류", "→ Item", "→ 파트명", "→ 유형", "→ 전압", "→ Value", "→ 패키지", "→ Tolerance", "→ 제조사", "→ 새 품명", "→ 새 분류", "확인할 점"]


def plan(rows: list[Material]) -> list[dict]:
    """자재마다 옮길 결과를 만든다 (DB 는 건드리지 않는다)."""
    out = []
    for m in rows:
        if m.item:
            out.append({"m": m, "status": "이미 표준 칸", "spec": None, "notes": []})
            continue
        spec, notes = spec_from_legacy(m.name, list(m.sub_levels or []))
        problem = spec_problem(spec)
        if problem or "Item 을 정하지 못했습니다" in notes:
            out.append({"m": m, "status": "확인 필요(옮기지 않음)", "spec": spec, "notes": notes + ([problem] if problem else [])})
        else:
            out.append({"m": m, "status": "옮김", "spec": spec, "notes": notes})
    return out


def apply_plan(items: list[dict]) -> int:
    """'옮김' 인 자재에 표준 칸·품명·분류를 쓴다 (commit 은 호출한 쪽에서)."""
    n = 0
    for it in items:
        if it["status"] != "옮김":
            continue
        m, spec = it["m"], it["spec"]
        name, levels = derive_name_levels(spec)
        for k in SPEC_FIELDS:
            setattr(m, k, spec.get(k))
        m.name, m.sub_levels = name, levels
        logger.debug(f"[MaterialRestructure] {m.code}: {name} {levels}")
        n += 1
    return n


def write_csv(items: list[dict], path: Path) -> None:
    with open(path, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(HEAD)
        for it in items:
            m, spec = it["m"], it["spec"]
            new_name, new_levels = derive_name_levels(spec) if spec and it["status"] == "옮김" else ("", [])
            w.writerow(
                [m.code, it["status"], m.name, " / ".join(m.sub_levels or [])]
                + [(spec or {}).get(k) or "" for k in SPEC_FIELDS]
                + [new_name, " / ".join(new_levels), "; ".join(it["notes"])]
            )


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--apply", action="store_true", help="실제로 DB 를 바꾼다 (없으면 미리보기만)")
    ap.add_argument("--yes", action="store_true", help="--apply 확인 (백업을 마쳤다는 뜻)")
    ap.add_argument("--csv", default="restructure_preview.csv", help="미리보기 파일 이름")
    args = ap.parse_args()
    setup_logging()

    db = SessionLocal()
    try:
        rows = db.query(Material).filter(Material.category == "ic").order_by(Material.code).all()
        items = plan(rows)
        write_csv(items, Path(args.csv))
        count = lambda s: sum(1 for i in items if i["status"] == s)
        logger.info(f"[MaterialRestructure] 회로부품 {len(rows)}종: 옮김 {count('옮김')} / 이미 표준 {count('이미 표준 칸')} / 확인 필요 {count('확인 필요(옮기지 않음)')}")
        print(f"회로부품 {len(rows)}종 → 옮김 {count('옮김')}, 이미 표준 칸 {count('이미 표준 칸')}, 확인 필요 {count('확인 필요(옮기지 않음)')}")
        print(f"결과 목록: {Path(args.csv).resolve()}")
        flagged = [i for i in items if i["notes"]]
        if flagged:
            print(f"확인할 점이 있는 자재 {len(flagged)}종:")
            for i in flagged[:30]:
                print(f"  {i['m'].code} {i['m'].name}: {'; '.join(i['notes'])}")
        if not args.apply:
            print("미리보기만 했습니다 (DB 는 바뀌지 않았습니다). 적용하려면 백업 후 --apply --yes 를 붙여 다시 실행하세요.")
            return 0
        if not args.yes:
            print("--apply 는 --yes 와 함께 써야 합니다 (먼저 백업을 해 두세요).")
            return 2
        apply_plan(items)
        db.commit()
        print(f"{count('옮김')}종을 표준 칸으로 옮겼습니다.")
        return 0
    except Exception:
        db.rollback()
        logger.exception("[MaterialRestructure] 실패: 아무것도 바꾸지 않았습니다")
        raise
    finally:
        db.close()


if __name__ == "__main__":
    sys.exit(main())
