import { Platform } from 'react-native'
import * as Device from 'expo-device'
import * as ScreenOrientation from 'expo-screen-orientation'

// UIKit handles fold and rotation for resizable iOS 27 scenes. Android still
// needs rotation enabled on tablets so their activity can fill the display.
export async function applyOrientationLock(): Promise<void> {
  if (Platform.OS === 'ios' && Number.parseInt(String(Platform.Version), 10) >= 27) return

  try {
    const type = await Device.getDeviceTypeAsync()
    if (type === Device.DeviceType.TABLET) {
      // Tablets: allow all orientations. The landscape 3-column library grid
      // and the two-column chart mode depend on this.
      await ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.ALL)
    } else {
      await ScreenOrientation.lockAsync(
        ScreenOrientation.OrientationLock.PORTRAIT_UP,
      )
    }
  } catch {
    // Non-fatal: if the native module is unavailable (e.g. an old dev client
    // that predates this dependency), fall back to whatever the OS chooses.
  }
}
