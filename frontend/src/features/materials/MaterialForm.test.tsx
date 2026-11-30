// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MaterialForm } from "./MaterialForm";

const api = vi.hoisted(() => ({ apiPost: vi.fn(), apiGet: vi.fn(), apiPut: vi.fn() }));
vi.mock("../../lib/api", async (orig) => ({ ...(await orig<typeof import("../../lib/api")>()), ...api }));

beforeEach(() => {
  api.apiGet.mockImplementation(async (path: string) => (path === "/api/materials/level-history" ? { levels: [["MCU", "저항"], ["Cortex-M3", "Cortex-M4"], ["LQFP48"]] } : {}));
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderForm() {
  render(
    <MemoryRouter initialEntries={["/materials/new"]}>
      <Routes>
        <Route path="/materials/new" element={<MaterialForm basePath="/materials" />} />
        <Route path="/materials/:id" element={<p>상세 화면</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

const registerBtn = () => screen.getByRole("button", { name: "등록" }) as HTMLButtonElement;

describe("자재 등록 폼 (시안 A-3)", () => {
  it("품목 칩은 6개: 회로부품은 전용·범용 칩으로 나뉘어 있고 바로 눌러 고른다", () => {
    renderForm();
    expect(within(screen.getByRole("radiogroup", { name: "품목" })).getAllByRole("radio").map((b) => b.textContent)).toEqual(["회로부품 전용", "회로부품 범용", "사출물", "부자재", "포장재", "소모품"]);
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "회로부품 전용" }));
    expect(screen.getByRole("radio", { name: "회로부품 전용" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("radio", { name: "회로부품 범용" }).getAttribute("aria-checked")).toBe("false");
    expect(screen.getByTestId("preview-path").textContent).toBe("회로부품 › 전용");
    expect(within(screen.getByLabelText("미리보기")).getByText("EC")).toBeTruthy();
  });

  it("회로부품은 전용/범용을 고르기 전에는 등록할 수 없고, 다른 품목은 종류 없이 등록된다", () => {
    renderForm();
    expect(registerBtn().disabled).toBe(true);
    expect(screen.getByText("회로부품은 전용 / 범용 중 하나를 골라 주세요.")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "포장재" }));
    expect(registerBtn().disabled).toBe(false);
    expect(within(screen.getByLabelText("미리보기")).getByText("PK")).toBeTruthy();
  });

  it("속성 칸을 누르면 그 칸 자리에 이전에 쓴 속성이 나열되고, 글자를 치면 걸러지며, 누르면 입력된다", async () => {
    renderForm();
    await act(async () => {}); // 이전 속성을 불러오기를 기다린다
    fireEvent.click(screen.getByRole("radio", { name: "부자재" })); // 회로부품은 표준 칸으로 적고, 속성 칸은 다른 품목에서 쓴다
    expect(screen.queryByRole("listbox")).toBeNull();
    const first = screen.getByLabelText("속성 1");
    fireEvent.focus(first);
    expect(within(screen.getByRole("listbox")).getAllByRole("option").map((o) => o.textContent)).toEqual(["MCU", "저항"]);
    fireEvent.change(first, { target: { value: "저" } });
    expect(within(screen.getByRole("listbox")).getAllByRole("option").map((o) => o.textContent)).toEqual(["저항"]);
    fireEvent.click(within(screen.getByRole("listbox")).getByRole("button", { name: "저항" }));
    expect((first as HTMLInputElement).value).toBe("저항");
    fireEvent.focus(screen.getByLabelText("속성 2")); // 2번째 칸은 2번째 칸에 쓴 값들
    expect(within(screen.getByRole("listbox")).getAllByRole("option").map((o) => o.textContent)).toEqual(["Cortex-M3", "Cortex-M4"]);
  });

  it("처음 입고는 평소 개 한 칸뿐이고, 릴을 고를 때만 개수 × 릴 수 칸이 나온다 (곱한 총 개수 표시)", () => {
    renderForm();
    expect(screen.queryByLabelText("입고 릴 1 개수")).toBeNull();
    fireEvent.click(within(screen.getByRole("group", { name: "입고 단위" })).getByRole("button", { name: "릴" }));
    fireEvent.change(screen.getByLabelText("입고 릴 1 개수"), { target: { value: "2500" } });
    fireEvent.change(screen.getByLabelText("입고 릴 1 릴 수"), { target: { value: "3" } });
    expect(screen.getByLabelText("입고 총 개수").textContent).toBe("3릴 (7,500개)");
    fireEvent.click(within(screen.getByRole("group", { name: "입고 단위" })).getByRole("button", { name: "개" }));
    expect(screen.queryByLabelText("입고 릴 1 개수")).toBeNull(); // 개로 돌아가면 다시 사라진다
  });

  it("회로부품은 Item 을 고르면 그 부품에 필요한 칸만 나오고, 표준 칸·개(또는 릴)를 담아 저장한다", async () => {
    api.apiPost.mockResolvedValue({ id: 9 });
    renderForm();
    fireEvent.click(screen.getByRole("radio", { name: "회로부품 범용" }));
    expect(screen.queryByLabelText("Value")).toBeNull(); // Item 을 고르기 전에는 칸이 없다
    fireEvent.click(screen.getByRole("radio", { name: "resistor" }));
    expect(screen.queryByLabelText("유형")).toBeNull(); // 저항에는 유형·전압 칸이 없다
    fireEvent.change(screen.getByLabelText("Value"), { target: { value: "4K7" } });
    fireEvent.change(screen.getByLabelText("패키지"), { target: { value: "0603" } });
    fireEvent.change(screen.getByLabelText("Tolerance"), { target: { value: "5%" } });
    expect(screen.getByTestId("preview-path").textContent).toBe("회로부품 › 범용 › resistor › 0603 › 5%");
    fireEvent.click(within(screen.getByRole("group", { name: "입고 단위" })).getByRole("button", { name: "릴" }));
    fireEvent.change(screen.getByLabelText("입고 릴 1 개수"), { target: { value: "5000" } });
    fireEvent.change(screen.getByLabelText("입고 릴 1 릴 수"), { target: { value: "2" } });
    fireEvent.click(registerBtn());
    await waitFor(() => expect(screen.getByText("상세 화면")).toBeTruthy());
    expect(api.apiPost).toHaveBeenCalledWith(
      "/api/materials",
      expect.objectContaining({
        category: "ic",
        kind: "general",
        name: "",
        sub_levels: [],
        spec: expect.objectContaining({ item: "resistor", value: "4K7", package: "0603", tolerance: "5%" }),
        initial_in: expect.objectContaining({ reel_groups: [{ per_reel: 5000, reels: 2 }] }),
      }),
    );
  });

  it("회로부품은 Item 과 Value(또는 파트명)가 없으면 저장하지 않는다", async () => {
    renderForm();
    fireEvent.click(screen.getByRole("radio", { name: "회로부품 범용" }));
    fireEvent.click(registerBtn());
    expect(await screen.findByText("Item 을 골라 주세요.")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "CAP" }));
    fireEvent.click(registerBtn());
    expect(await screen.findByText("Value(값)를 입력해 주세요.")).toBeTruthy();
    expect(api.apiPost).not.toHaveBeenCalled();
  });

  it("개로 적고 개수를 비워 두면 입고 기록 없이 저장된다 (포장재는 종류 없음)", async () => {
    api.apiPost.mockResolvedValue({ id: 9 });
    renderForm();
    fireEvent.click(screen.getByRole("radio", { name: "포장재" }));
    fireEvent.change(screen.getByLabelText("품명"), { target: { value: "포장 박스 A형" } });
    fireEvent.click(registerBtn());
    await waitFor(() => expect(screen.getByText("상세 화면")).toBeTruthy());
    expect(api.apiPost).toHaveBeenCalledWith("/api/materials", expect.objectContaining({ category: "packaging", kind: null, name: "포장 박스 A형", memo: null }));
    expect(api.apiPost.mock.calls[0][1]).not.toHaveProperty("initial_in");
  });
});
