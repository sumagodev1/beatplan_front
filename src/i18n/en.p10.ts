/**
 * Phase 10 (PHASE10_CONTRACT §8) — web changes that come with the mobile app: form uploads (photo / file /
 * signature through the files API), records sort, the studio "available offline on the phone" setting, the app-version
 * deviceTime setting, start field work, ISSUE / TASK plan item sources, dropped GPS points and notification links.
 * Business nouns only through tenant terminology placeholders.
 */
export const enP10 = {
  // uploads (§8.1)
  'upload.typeNotAllowed': 'This type of file is not allowed here. Allowed: {types}.',
  'upload.tooLarge': 'This file is too large. The limit is {max} MB.',
  'upload.unavailable': 'File not available',
  'upload.file': 'File',
  'upload.view': 'View {name}',
  'upload.maxReached': 'You can add up to {max} files here.',
  'upload.progress': '{pct}%',
  'upload.cancel': 'Cancel upload of {name}',
  'upload.retry': 'Try uploading {name} again',
  'upload.uploadingName': 'Uploading {name}',
  'upload.failed': 'Upload failed: {reason}',
  'upload.loadingRules': 'Loading upload rules',
  'upload.rulesFailed': 'Could not load the upload rules.',
  'upload.notOffered': 'Uploads are not available for this field.',
  'upload.dropHint': 'Click or drop files here · {types} · up to {max} MB each',
  'upload.noCanvas': 'This browser cannot save the signature. Try another browser.',
  'upload.signatureOf': 'Signature for {label}',
  'upload.saveSignature': 'Save signature',
  'upload.retrySave': 'Try saving again',
  'upload.status.PENDING_UPLOAD': 'Waiting for upload',
  'upload.status.QUARANTINED': 'Held for a safety check',
  'upload.status.REJECTED': 'Rejected',
  'upload.status.MISSING': 'Missing',
  'upload.status.DELETED': 'Deleted',
  'upload.block.uploading': '{label}: a file is still uploading. Wait for it to finish or cancel it, then save again.',
  'upload.block.failed': '{label}: an upload failed. Try it again or remove it, then save again.',
  'upload.block.unsaved': '{label}: the signature is drawn but not saved. Press Save signature or clear it, then save again.',
  'upload.block.more': '({n} more field(s) not finished.)',
  'upload.photoUnreadable': 'This photo cannot be read in this browser, so it was not sent. Save it as JPEG or PNG and try again.',
  'upload.said.uploaded': '{name} uploaded',
  'upload.said.cancelled': 'Upload of {name} cancelled',
  'upload.said.removed': '{name} removed',
  'upload.signatureNotSaved': 'Not saved yet',
  'sub.versionN': 'Form v{n}',
  'rec.sortBy': 'Sort by',
  'p10.mgrRec.nav': 'Records',
  'p10.mgrRec.title': 'Records',
  'p10.mgrRec.subtitle': 'Records of your organization’s own lists that you can see. What you can change follows your role.',
  'p10.mgrRec.none': 'No records to show',
  'p10.mgrRec.noneBody': 'Your role does not include any record lists yet. Ask your organization admin if you need one.',
  'rec.sortDefault': 'Latest change first',
  'rec.sortAsc': '{col}: ascending',
  'rec.sortDesc': '{col}: descending',
  // studio entity (§8.3)
  'eb.mobileOffline': 'Available offline on the phone',
  'eb.mobileOfflineHint': 'People get their own records of this type on the phone and can add or change them without a network; they sync when the phone is back online. Records of other people stay online only.',
  // Super Admin app versions (§8.4, D-12)
  'sa.app.deviceTime': 'Phone time required from build',
  'sa.app.deviceTimeHint': 'Builds from this number must send the phone time with every sync, or the sync is refused. Leave empty to not require it; set it once this build is the minimum supported.',
  'sa.app.deviceTimeFrom': 'Phone time required from build {build}',
  // attendance / tracking (§8.5)
  'p10.att.fieldWorkStarted': 'Field work started',
  'p10.att.fieldWorkAt': 'field work from {time}',
  'p9.attEvent.FIELD_WORK_STARTED': 'Field work started',
  'p10.trk.dropped': 'Dropped on phone',
  'p10.trk.droppedHint': 'Location points the phone could not keep because its storage buffer was full. Coverage for this day is lower than what was recorded.',
  'p10.trk.providers': 'Location source',
  'p9.locProvider.expo': 'Phone location',
  'p9.locProvider.licensed': 'Licensed tracker',
  'p9.locProvider.mock': 'Test data',
  // policy (§8.4): the server labels it in en / hi / mr; the web bundle keeps the English wording of the other fields
  'rbac.policy.f.attendance.startFieldWorkStep': 'Start field work step after check-in',
  // notification deep links (§11.5)
  'p10.notif.toInbox': 'Go to the inbox',
  // plan item sources (§8.5)
  'p8.source.ISSUE': 'From issue',
  'p8.source.TASK': 'From task',
  'p8.source.DUE': 'Due',
  'p8.source.RESCHEDULED': 'Rescheduled',
} as const;
