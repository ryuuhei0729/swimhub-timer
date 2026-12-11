/**
 * 編集の画面を開く入口 (hooks/useOpenEditing.ts)。スタックに古い編集の画面が残っていたら
 * 先に全部閉じてから開き、編集の画面が2つ重ならないようにする。
 */
import { renderHook } from "@testing-library/react-native";
import { useOpenEditing } from "../hooks/useOpenEditing";

let mockRootState: unknown;
const mockRouter = {
  push: jest.fn(),
  dismissAll: jest.fn(),
  canDismiss: jest.fn(() => true),
};
jest.mock("expo-router", () => ({
  useRouter: () => mockRouter,
  useNavigationContainerRef: () => ({ isReady: () => true, getRootState: () => mockRootState }),
}));

const stackOf = (...names: string[]) => ({
  routes: [
    {
      name: "__root",
      state: { routes: [{ name: "(app)", state: { routes: names.map((name) => ({ name })) } }] },
    },
  ],
});

beforeEach(() => {
  jest.clearAllMocks();
  mockRouter.canDismiss.mockReturnValue(true);
});

it("ホームだけなら、そのまま開く", async () => {
  mockRootState = stackOf("index");
  mockRouter.canDismiss.mockReturnValue(false);
  const { result } = await renderHook(() => useOpenEditing());
  result.current("/editor");

  expect(mockRouter.dismissAll).not.toHaveBeenCalled();
  expect(mockRouter.push).toHaveBeenCalledWith("/editor");
});

it.each([
  [["index", "editor", "index"]],
  [["index", "editor", "export", "index"]],
  [["index", "capture", "index"]],
])("古い編集の画面が残っている %j なら、全部閉じてから開く", async (names) => {
  mockRootState = stackOf(...names);
  const { result } = await renderHook(() => useOpenEditing());
  result.current("/capture");

  expect(mockRouter.dismissAll).toHaveBeenCalledTimes(1);
  expect(mockRouter.push).toHaveBeenCalledWith("/capture");
  expect(mockRouter.dismissAll.mock.invocationCallOrder[0]).toBeLessThan(
    mockRouter.push.mock.invocationCallOrder[0]!,
  );
});
