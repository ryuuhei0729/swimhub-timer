import { Alert, Linking, Platform } from "react-native";
import { SWIMHUB_APP_STORE_URL } from "./config";

/**
 * SwimHub 本体を開く。canOpenURL は使わず (LSApplicationQueriesSchemes を足さないため)、
 * 開けなければ iOS は App Store、Android は案内文だけを出す (Google Play は未公開)。
 */
export async function openSwimHub(url: string, notInstalledMessage: string): Promise<void> {
  try {
    await Linking.openURL(url);
  } catch {
    if (Platform.OS === "ios") {
      await Linking.openURL(SWIMHUB_APP_STORE_URL).catch(() => {});
    } else {
      Alert.alert(notInstalledMessage);
    }
  }
}
