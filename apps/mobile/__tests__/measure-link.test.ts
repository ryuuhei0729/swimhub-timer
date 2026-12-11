/**
 * 起動中に SwimHub から計測の依頼が届いたときの扱い (lib/handoff/measure-link.ts) と、
 * その URL で expo-router に遷移させないこと (app/+native-intent.tsx)。
 * 編集中に依頼が来ると編集画面が2つ重なり、再生位置やスプリットが壊れていた。
 */
import {
  createWarmMeasureLinkHandler,
  hasEditingRoute,
  isMeasureLink,
  type WarmMeasureLinkDeps,
} from "../lib/handoff/measure-link";
import { redirectSystemPath } from "../app/+native-intent";

const REQUEST_ID = "0d9f8e7c-6b5a-4c3d-9e2f-1a0b9c8d7e6f";
const OTHER_ID = "1e0a9f8d-7c6b-4d5e-8f3a-2b1c0d9e8f7a";
const urlFor = (id: string) =>
  `swimhubtimer://measure?requestId=${id}&distance=100&returnUrl=${encodeURIComponent(`swimhub://timer-result/${id}`)}`;
const requestFor = (id: string) => ({
  requestId: id,
  distance: 100,
  returnUrl: `swimhub://timer-result/${id}`,
});

// expo-router の実際の状態の形: __root の下に (app) の Stack がある
const stackOf = (...names: string[]) => ({
  routes: [
    {
      name: "__root",
      state: { routes: [{ name: "(app)", state: { routes: names.map((name) => ({ name })) } }] },
    },
  ],
});

describe("isMeasureLink", () => {
  it.each([
    urlFor(REQUEST_ID),
    "swimhubtimer://measure",
    "/measure?requestId=x",
    "measure",
  ])("%s は依頼の URL", (url) => {
    expect(isMeasureLink(url)).toBe(true);
  });

  it.each([
    "swimhubtimer://auth/callback?code=x",
    "swimhubtimer://measurement",
    "/editor",
    "",
    null,
  ])("%s は依頼の URL ではない", (url) => {
    expect(isMeasureLink(url)).toBe(false);
  });
});

describe("hasEditingRoute", () => {
  it.each([
    [["index", "editor"]],
    [["index", "capture"]],
    [["index", "editor", "export"]],
    [["index", "editor", "export", "paywall"]],
  ])("%j は編集中", (names) => {
    expect(hasEditingRoute(stackOf(...names))).toBe(true);
  });

  it.each([[["index"]], [["index", "account"]], [["index", "paywall"]]])(
    "%j は編集中ではない",
    (names) => {
      expect(hasEditingRoute(stackOf(...names))).toBe(false);
    },
  );

  it("状態がまだ無ければ編集中ではない", () => {
    expect(hasEditingRoute(undefined)).toBe(false);
  });
});

describe("redirectSystemPath", () => {
  it("起動中に届いた依頼の URL では遷移しない (null)", () => {
    expect(redirectSystemPath({ path: urlFor(REQUEST_ID), initial: false })).toBeNull();
  });

  it("起動時の依頼の URL は従来どおり /measure に任せる", () => {
    const path = urlFor(REQUEST_ID);
    expect(redirectSystemPath({ path, initial: true })).toBe(path);
  });

  it("依頼以外の URL はそのまま", () => {
    const path = "swimhubtimer://auth/callback?code=x";
    expect(redirectSystemPath({ path, initial: false })).toBe(path);
  });
});

describe("createWarmMeasureLinkHandler", () => {
  function setup(opts: { names?: string[]; authenticated?: boolean } = {}) {
    let rootState: unknown = stackOf(...(opts.names ?? ["index"]));
    const answers: { confirm: () => void; cancel: () => void }[] = [];
    const deps = {
      getRootState: jest.fn(() => rootState),
      isAuthenticated: jest.fn(() => opts.authenticated ?? true),
      confirmReplace: jest.fn((confirm: () => void, cancel: () => void) => {
        answers.push({ confirm, cancel });
      }),
      dismissToHome: jest.fn(),
      resetEditor: jest.fn(),
      saveRequest: jest.fn(),
    } satisfies WarmMeasureLinkDeps;
    const handle = createWarmMeasureLinkHandler(deps);
    return {
      deps,
      handle,
      answers,
      setStack: (...names: string[]) => {
        rootState = stackOf(...names);
      },
    };
  }

  it("編集中でなければ、確認せずにホームへ戻して依頼を保存する", () => {
    const { deps, handle } = setup({ names: ["index", "account"] });
    handle(urlFor(REQUEST_ID));

    expect(deps.confirmReplace).not.toHaveBeenCalled();
    expect(deps.dismissToHome).toHaveBeenCalledTimes(1);
    expect(deps.resetEditor).not.toHaveBeenCalled();
    expect(deps.saveRequest).toHaveBeenCalledWith(requestFor(REQUEST_ID));
  });

  it("未ログインなら、遷移せず依頼の保存だけする (ログイン後に AuthGate がホームへ送る)", () => {
    const { deps, handle } = setup({ names: [], authenticated: false });
    handle(urlFor(REQUEST_ID));

    expect(deps.dismissToHome).not.toHaveBeenCalled();
    expect(deps.saveRequest).toHaveBeenCalledWith(requestFor(REQUEST_ID));
  });

  it("編集中なら確認を出し、答えるまでは何も変えない", () => {
    const { deps, handle } = setup({ names: ["index", "editor"] });
    handle(urlFor(REQUEST_ID));

    expect(deps.confirmReplace).toHaveBeenCalledTimes(1);
    expect(deps.dismissToHome).not.toHaveBeenCalled();
    expect(deps.resetEditor).not.toHaveBeenCalled();
    expect(deps.saveRequest).not.toHaveBeenCalled();
  });

  it("OK なら編集を閉じてから依頼を保存する", () => {
    const { deps, handle, answers } = setup({ names: ["index", "editor", "export"] });
    handle(urlFor(REQUEST_ID));
    answers[0]!.confirm();

    expect(deps.dismissToHome).toHaveBeenCalledTimes(1);
    expect(deps.resetEditor).toHaveBeenCalledTimes(1);
    expect(deps.saveRequest).toHaveBeenCalledWith(requestFor(REQUEST_ID));
    const order = [deps.dismissToHome, deps.resetEditor, deps.saveRequest].map(
      (fn) => fn.mock.invocationCallOrder[0],
    );
    expect(order).toEqual([...order].sort((a, b) => a! - b!));
  });

  it("キャンセルなら編集を続け、依頼は保存しない", () => {
    const { deps, handle, answers } = setup({ names: ["index", "capture"] });
    handle(urlFor(REQUEST_ID));
    answers[0]!.cancel();

    expect(deps.dismissToHome).not.toHaveBeenCalled();
    expect(deps.resetEditor).not.toHaveBeenCalled();
    expect(deps.saveRequest).not.toHaveBeenCalled();
  });

  it("確認中に次の依頼が来たら、ダイアログを重ねず、OK で最新の依頼を始める", () => {
    const { deps, handle, answers } = setup({ names: ["index", "editor"] });
    handle(urlFor(REQUEST_ID));
    handle(urlFor(OTHER_ID));

    expect(deps.confirmReplace).toHaveBeenCalledTimes(1);
    answers[0]!.confirm();
    expect(deps.saveRequest).toHaveBeenCalledTimes(1);
    expect(deps.saveRequest).toHaveBeenCalledWith(requestFor(OTHER_ID));
  });

  it("キャンセルのあとに届いた依頼では、もう一度確認する", () => {
    const { deps, handle, answers } = setup({ names: ["index", "editor"] });
    handle(urlFor(REQUEST_ID));
    answers[0]!.cancel();
    handle(urlFor(OTHER_ID));

    expect(deps.confirmReplace).toHaveBeenCalledTimes(2);
    answers[1]!.confirm();
    expect(deps.saveRequest).toHaveBeenCalledWith(requestFor(OTHER_ID));
  });

  it("OK とキャンセルが両方呼ばれても (Android の onDismiss など)、処理は1回だけ", () => {
    const { deps, handle, answers } = setup({ names: ["index", "editor"] });
    handle(urlFor(REQUEST_ID));
    answers[0]!.confirm();
    answers[0]!.cancel();
    answers[0]!.confirm();

    expect(deps.dismissToHome).toHaveBeenCalledTimes(1);
    expect(deps.saveRequest).toHaveBeenCalledTimes(1);
  });

  it("古いダイアログの応答が後から来ても、次のダイアログの確認を消さない", () => {
    const { deps, handle, answers } = setup({ names: ["index", "editor"] });
    handle(urlFor(REQUEST_ID));
    answers[0]!.cancel();
    handle(urlFor(OTHER_ID));
    answers[0]!.cancel(); // 1つ目のダイアログの遅れた onDismiss
    answers[0]!.confirm();

    expect(deps.saveRequest).not.toHaveBeenCalled();
    answers[1]!.confirm();
    expect(deps.saveRequest).toHaveBeenCalledWith(requestFor(OTHER_ID));
  });

  it("検証に通らない依頼は、編集中でも確認を出さずに無視する", () => {
    const { deps, handle } = setup({ names: ["index", "editor"] });
    handle(
      `swimhubtimer://measure?requestId=${REQUEST_ID}&returnUrl=${encodeURIComponent("swimhub://auth/callback?code=x")}`,
    );

    expect(deps.confirmReplace).not.toHaveBeenCalled();
    expect(deps.saveRequest).not.toHaveBeenCalled();
    expect(deps.dismissToHome).not.toHaveBeenCalled();
  });
});
