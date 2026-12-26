package com.olgamobile.ble

import androidx.credentials.ClearCredentialStateRequest
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import kotlinx.coroutines.*
import org.json.JSONObject

class OlgaSignInModule(private val context: ReactApplicationContext) : NativeOlgaSignInSpec(context) {
  companion object { const val NAME = NativeOlgaSignInSpec.NAME }
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
  private val manager by lazy { CredentialManager.create(context) }
  override fun getName() = NAME

  override fun authenticate(provider: String, nonce: String, audience: String, promise: Promise) {
    scope.launch {
      try {
        val activity = context.currentActivity ?: error("No activity")
        require(provider == "GOOGLE")
        val option = GetSignInWithGoogleOption.Builder(audience).setNonce(nonce).build()
        val request = GetCredentialRequest.Builder().addCredentialOption(option).build()
        val response = manager.getCredential(activity, request)
        val credential = GoogleIdTokenCredential.createFrom(response.credential.data)
        promise.resolve(JSONObject().put("token", credential.idToken).put("name", credential.displayName).toString())
      } catch (e: GetCredentialCancellationException) {
        // Google reports a refused sign-in ("[16] Account reauth failed", e.g. this
        // app's signing key isn't registered) as a cancel. Only a real cancel is silent.
        if (e.message?.contains("reauth", ignoreCase = true) == true)
          promise.reject("SIGN_IN_FAILED", "Google sign-in did not complete.")
        else
          promise.reject("SIGN_IN_CANCELLED", "Sign-in cancelled.")
      } catch (_: Exception) {
        promise.reject("SIGN_IN_FAILED", "Google sign-in did not complete.")
      }
    }
  }

  override fun clear(promise: Promise) {
    scope.launch {
      runCatching { manager.clearCredentialState(ClearCredentialStateRequest()) }
      promise.resolve(null)
    }
  }

  override fun invalidate() {
    scope.cancel()
    super.invalidate()
  }
}
