/* Mocks for native modules so test files that import them don't crash on load.
 * Extend as component tests are implemented. */

// 本物の MMKV と同じく、同じ id の createMMKV は同じ中身を共有する。以前は呼び出しごとに
// 空の Map を返していたため、呼び出しのたびに createMMKV し直す実装では、書いた値が次の読み出しで
// 消えていた (永続化を検証できなかった)。同じ id を別々のモジュールが開く場合 (計測要求のストアと
// lastLoginMethod は同じ "swimhub-timer-settings") も、本物と同じく中身を共有する。
// 中身はテストファイルごとに空から始まる (jest のグローバルはファイル単位)。
jest.mock("react-native-mmkv", () => ({
  createMMKV: (config) => {
    const id = config?.id ?? "mmkv.default";
    const stores = (globalThis.__mockMmkvStores ??= new Map());
    if (!stores.has(id)) stores.set(id, new Map());
    const store = stores.get(id);
    return {
      getString: (k) => store.get(k) ?? undefined,
      set: (k, v) => store.set(k, v),
      remove: (k) => store.delete(k),
      clearAll: () => store.clear(),
    };
  },
}));

// expo-store-review: ネイティブモジュールを読み込まない。既定は「使えない端末」
jest.mock("expo-store-review", () => ({
  isAvailableAsync: jest.fn(async () => false),
  requestReview: jest.fn(async () => {}),
}));

jest.mock("react-native-purchases", () => ({
  __esModule: true,
  default: {
    configure: jest.fn(),
    logIn: jest.fn(),
    getOfferings: jest.fn(),
    purchasePackage: jest.fn(),
    restorePurchases: jest.fn(),
    addCustomerInfoUpdateListener: jest.fn(),
  },
  LOG_LEVEL: { DEBUG: "DEBUG" },
}));

jest.mock("react-native-google-mobile-ads", () => ({
  __esModule: true,
  default: () => ({ initialize: jest.fn() }),
  RewardedAd: { createForAdRequest: jest.fn() },
  RewardedAdEventType: {},
  TestIds: {},
}));

jest.mock("expo-secure-store", () => ({
  getItem: jest.fn(() => null),
  setItem: jest.fn(),
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
}));

jest.mock("expo-haptics", () => ({
  impactAsync: jest.fn(),
  notificationAsync: jest.fn(),
  ImpactFeedbackStyle: {},
  NotificationFeedbackType: {},
}));

// 書き出し画面のプレビュー (ExportPreview) が使う。ネイティブの再生は読み込まず、
// VideoView は testID 付きの View に置き換える。
jest.mock("expo-video", () => {
  const { View } = require("react-native");
  const React = require("react");
  const player = { play: jest.fn(), pause: jest.fn(), currentTime: 0, loop: false, muted: false };
  return {
    __mockPlayer: player,
    useVideoPlayer: (_source, setup) => {
      setup?.(player);
      return player;
    },
    VideoView: (props) =>
      React.createElement(View, {
        testID: props.nativeControls ? "video-view-fullscreen" : "video-view-thumbnail",
      }),
  };
});

// ライブラリ同梱のモック: Provider が無くても insets 0 を返し、SafeAreaView などは実物のまま。
jest.mock("react-native-safe-area-context", () =>
  require("react-native-safe-area-context/jest/mock").default,
);
