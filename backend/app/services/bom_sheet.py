"""BOM 엑셀(.xlsx)을 화면에 그대로 보여 주기 위한 읽기. 양식은 항상 같다:
맨 위 제목(프로젝트명/회차) → 'No' 로 시작하는 머리글 줄 → 부품 줄들.
옛 수불·재고 기록 시트는 숨겨 두는 파일이라, 보이는 시트(없으면 마지막 시트)를 보여 준다."""
import io
from datetime import date, datetime

from openpyxl import load_workbook

from app.logging_config import get_logger

logger = get_logger("BomSheet")

MAX_ROWS = 2000
MAX_COLS = 40


class BomSheetError(ValueError):
    pass


def _text(value, header: str) -> str:
    if value is None:
        return ""
    if isinstance(value, (datetime, date)):
        return value.strftime("%Y-%m-%d")
    if isinstance(value, bool):
        return "O" if value else ""
    if isinstance(value, float):
        if header.strip().lower() == "tolerance" and 0 < value <= 1:  # 0.05 → 5% (엑셀에는 퍼센트 서식)
            pct = round(value * 100, 2)
            return f"{int(pct) if pct == int(pct) else pct}%"
        return str(int(value)) if value == int(value) else str(round(value, 6))
    return str(value).strip()


def _header_index(grid: list[list]) -> int | None:
    return next((i for i, r in enumerate(grid) if r and str(r[0] or "").strip().lower() == "no"), None)


def _grid(ws) -> list[list]:
    return [list(r) for r in ws.iter_rows(max_col=MAX_COLS, values_only=True)]


def read_bom_sheet(content: bytes, sheet: str | None = None) -> dict:
    try:
        wb = load_workbook(io.BytesIO(content), data_only=True)
    except Exception as exc:  # 깨진 파일, 암호 파일 등
        logger.warning(f"[BomSheet] 엑셀 열기 실패: {exc}")
        raise BomSheetError("엑셀 파일을 열 수 없습니다. 올바른 .xlsx 파일인지 확인해 주세요.") from exc
    # 보이는 시트 중 BOM 양식(머리글 'No' 줄)이 있는 것만 후보. 숨겨 둔 옛 기록 시트와 빈 시트는 뺀다.
    grids = {ws.title: _grid(ws) for ws in wb.worksheets if ws.sheet_state == "visible"}
    names = [n for n, g in grids.items() if _header_index(g) is not None]
    if not names:
        raise BomSheetError("BOM 양식이 아닙니다. 머리글 줄('No', 'Item', 'Reference number' ...)을 찾지 못했습니다.")
    if sheet is not None and sheet not in names:
        raise BomSheetError("그런 시트가 없습니다.")
    chosen = sheet or names[-1]  # 보이는 시트가 여럿이면 가장 나중 것이 최신 양식
    grid = grids[chosen]
    header_idx = _header_index(grid)
    assert header_idx is not None

    header_row = grid[header_idx]
    last_col = max((j for j, v in enumerate(header_row) if v not in (None, "")), default=-1)
    columns = [_text(v, "") for v in header_row[: last_col + 1]]
    title_parts = [_text(v, "") for r in grid[:header_idx] for v in r if v not in (None, "")]

    rows: list[list[str]] = []
    row_numbers: list[int] = []  # 각 줄의 엑셀 행 번호 (수량 고치기에서 어느 칸인지 가리킬 때 쓴다)
    for i, r in enumerate(grid[header_idx + 1 :], start=header_idx + 2):
        cells = [_text(v, columns[j]) for j, v in enumerate(r[: last_col + 1])]
        cells += [""] * (len(columns) - len(cells))
        if any(cells):
            rows.append(cells)
            row_numbers.append(i)
        if len(rows) >= MAX_ROWS:
            break
    logger.debug(f"[BomSheet] 읽기 완료: sheet={chosen}, columns={len(columns)}, rows={len(rows)}")
    return {
        "sheets": names,
        "sheet": chosen,
        "title": " ".join(title_parts),
        "columns": columns,
        "rows": rows,
        "row_numbers": row_numbers,
        "qty_col": qty_column(columns),
    }


QTY_HEADERS = ("수량", "qty", "quantity")


def qty_column(columns: list[str]) -> int | None:
    """머리글에서 '수량' 칸의 위치 (화면 bomSheetPlan.ts 의 sheetQty 와 같은 이름들)."""
    return next((j for j, c in enumerate(columns) if c.strip().lower() in QTY_HEADERS), None)


def set_bom_quantities(content: bytes, sheet: str, changes: list[tuple[int, int]], keep_vba: bool = False) -> tuple[bytes, list[tuple[int, object, int]]]:
    """BOM 엑셀의 '수량' 칸만 고쳐 새 파일 내용을 돌려준다. changes = [(엑셀 행 번호, 새 수량)].
    돌려주는 두 번째 값은 실제로 바뀐 칸 [(행, 전 값, 새 값)] (변경 이력용). 머리글 위나 표 밖의 행은 거절한다."""
    try:
        wb = load_workbook(io.BytesIO(content), keep_vba=keep_vba)
    except Exception as exc:
        raise BomSheetError("엑셀 파일을 열 수 없습니다.") from exc
    if sheet not in wb.sheetnames or wb[sheet].sheet_state != "visible":
        raise BomSheetError("그런 시트가 없습니다.")
    ws = wb[sheet]
    grid = _grid(ws)
    header_idx = _header_index(grid)
    if header_idx is None:
        raise BomSheetError("BOM 양식이 아닙니다.")
    header_row = grid[header_idx]
    col = qty_column([_text(v, "") for v in header_row])
    if col is None:
        raise BomSheetError("'수량' 칸을 찾지 못했습니다.")
    done: list[tuple[int, object, int]] = []
    for row, qty in changes:
        if row <= header_idx + 1 or row > len(grid):
            raise BomSheetError(f"고칠 수 없는 행입니다: {row}")
        cell = ws.cell(row=row, column=col + 1)
        before = cell.value
        if before != qty:
            cell.value = qty
            done.append((row, before, qty))
    out = io.BytesIO()
    wb.save(out)
    logger.debug(f"[BomSheet] 수량 고침: sheet={sheet}, 바뀐 칸 {len(done)}개")
    return out.getvalue(), done
