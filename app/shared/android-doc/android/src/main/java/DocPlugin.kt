// SPDX-License-Identifier: AGPL-3.0-or-later
package ru.ensoffice.doc

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Process
import android.provider.DocumentsContract
import androidx.activity.result.ActivityResult
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

@TauriPlugin
class DocPlugin(private val activity: Activity) : Plugin(activity) {
  @Command
  fun open(invoke: Invoke) {
    try {
      // Android понимает типы, а не расширения: показываем все файлы.
      val intent = Intent(Intent.ACTION_OPEN_DOCUMENT)
      intent.addCategory(Intent.CATEGORY_OPENABLE)
      intent.type = "*/*"
      intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
      startActivityForResult(invoke, intent, "openResult")
    } catch (ex: Exception) {
      invoke.reject(ex.message ?: "нет приложения для выбора файла")
    }
  }

  @ActivityCallback
  fun openResult(invoke: Invoke, result: ActivityResult) {
    val res = JSObject()
    val uri = if (result.resultCode == Activity.RESULT_OK) result.data?.data else null
    if (uri != null) res.put("uri", uri.toString())
    res.put("writable", uri != null && writable(uri))
    invoke.resolve(res)
  }

  /** Писать на место можно, только если дано право и само хранилище умеет запись. */
  private fun writable(uri: Uri): Boolean = try {
    val granted = activity.checkUriPermission(uri, Process.myPid(), Process.myUid(), Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
    granted == PackageManager.PERMISSION_GRANTED && DocumentsContract.isDocumentUri(activity, uri) &&
      activity.contentResolver.query(uri, arrayOf(DocumentsContract.Document.COLUMN_FLAGS), null, null, null)?.use {
        it.moveToFirst() && it.getInt(0) and DocumentsContract.Document.FLAG_SUPPORTS_WRITE != 0
      } == true
  } catch (ex: Exception) {
    false
  }
}
