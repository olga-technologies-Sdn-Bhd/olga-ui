package com.olgamobile.ble

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider

/** Registers the app's own native discovery and install handoff modules. */
class OlgaBlePackage : BaseReactPackage() {
  override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? =
    when (name) {
      OlgaSignInModule.NAME -> OlgaSignInModule(reactContext)
      OlgaBleModule.NAME -> OlgaBleModule(reactContext)
      OlgaDeferredCheckInModule.NAME -> OlgaDeferredCheckInModule(reactContext)
      else -> null
    }

  override fun getReactModuleInfoProvider() = ReactModuleInfoProvider {
    mapOf(
      OlgaSignInModule.NAME to ReactModuleInfo(OlgaSignInModule.NAME, OlgaSignInModule::class.java.name, false, false, false, true),
      OlgaDeferredCheckInModule.NAME to ReactModuleInfo(
        OlgaDeferredCheckInModule.NAME,
        OlgaDeferredCheckInModule::class.java.name,
        false, false, false, true,
      ),
      OlgaBleModule.NAME to
        ReactModuleInfo(
          OlgaBleModule.NAME,
          OlgaBleModule::class.java.name,
          false, // canOverrideExistingModule
          false, // needsEagerInit
          false, // isCxxModule
          true, // isTurboModule
        )
    )
  }
}
