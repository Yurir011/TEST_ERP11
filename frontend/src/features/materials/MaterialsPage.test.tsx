// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DialogContext, type DialogApi } from "../../components/ui/dialog/useDialog";
import { MaterialsPage } from "./MaterialsPage";
import type { Material, MaterialSpec } from "./types";

const api = vi.hoisted(() => ({ apiGet: vi.fn(), apiPost: vi.fn() }));
vi.mock("../../lib/api", async (orig) => ({ ...(await orig<typeof import("../../lib/api")>()), ...api }));
vi.mock("../../context/useAuth", () => ({ useAuth: () => ({ user: { id: 1, role: "staff" } }) }));
vi.mock("../../components/layout/MainLayout", () => ({ MainLayout: ({ children }: { children: ReactNode }) => <div>{children}</div> }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const dialogApi: DialogApi = { confirm: vi.fn(async () => true), prompt: vi.fn(), notify: vi.fn(), notifyError: vi.fn() };
const spec = (o: Partial<MaterialSpec>): MaterialSpec => ({ item: null, part_name: null, cap_type: null, voltage: null, value: null, package: null, tolerance: null, maker: null, ...o });
const mat = (id: number, name: string, sp: MaterialSpec | null, qty: number, levels: string[]): Material =>
  ({ id, code: `EG-${String(id).padStart(4, "0")}`, category: "ic", category_label: "회로부품", kind: "general", kind_label: "범용", name, sub_levels: levels, spec: sp, current_qty: qty, current_reels: null, last_in: null, last_out: null, updated_at: "" }) as Material;

describe("자재 목록: 회로부품은 BOM 엑셀 표와 같은 열", () => {
  it("Item 별 묶음에 Value·패키지·Tolerance·제조사 열이 있고, 값은 작은 것부터 나온다", async () => {
    api.apiGet.mockResolvedValue([
      mat(1, "10KΩ", spec({ item: "resistor", value: "10KΩ", package: "0402/1005", tolerance: "1%", maker: "UniOhm" }), 9000, ["resistor", "0402/1005", "1%", "UniOhm"]),
      mat(2, "750Ω", spec({ item: "resistor", value: "750Ω", package: "0402/1005", tolerance: "1%", maker: "WAISIN" }), 8000, ["resistor", "0402/1005", "1%", "WAISIN"]),
      mat(3, "4.7KΩ", spec({ item: "resistor", value: "4.7KΩ", package: "0402/1005", tolerance: "5%", maker: "SAMSUNG" }), 7000, ["resistor", "0402/1005", "5%", "SAMSUNG"]),
      mat(4, "MC96F8216SUBN(T)", spec({ item: "IC", part_name: "MC96F8216SUBN(T)", package: "24QFN", maker: "ABOV" }), 300, ["IC", "24QFN", "ABOV"]),
    ]);
    render(
      <DialogContext.Provider value={dialogApi}>
        <MemoryRouter>
          <MaterialsPage />
        </MemoryRouter>
      </DialogContext.Provider>,
    );
    const resistor = (await screen.findByRole("heading", { name: "resistor" })).closest("section")!;
    expect(within(resistor).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["", "품목 코드", "파트명", "Value", "패키지", "Tolerance", "제조사", "개수"]); // 모든 분류 표가 같은 열을 쓴다
    const values = within(resistor).getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell")[3].textContent);
    expect(values).toEqual(["750Ω", "4.7KΩ", "10KΩ"]); // 값 크기순
    const ic = screen.getByRole("heading", { name: "IC" }).closest("section")!;
    expect(within(ic).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["", "품목 코드", "파트명", "Value", "패키지", "Tolerance", "제조사", "개수"]);
  });
});
