/* Copy the built debug APK to a friendly name: "TA Diary.apk" (next to app-debug.apk). */
import { copyFileSync, existsSync } from 'node:fs';

const dir = 'android/app/build/outputs/apk/debug/';
const src = dir + 'app-debug.apk';
const dst = dir + 'TA Diary.apk';
if (!existsSync(src)) { console.error('APK not found: ' + src); process.exit(1); }
copyFileSync(src, dst);
console.log('APK ready: ' + dst);
