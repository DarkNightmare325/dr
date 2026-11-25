'use strict';
const { createPublicKey }=require('node:crypto');
const CLINIC_RECOVERY_SUPPORT_PUBLIC_KEY=createPublicKey('-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEA6HatcNlNI8520Rw9KgbfLY2sYOBAshJ2EGJhLiwdhVw=\n-----END PUBLIC KEY-----\n');
module.exports={CLINIC_RECOVERY_SUPPORT_PUBLIC_KEY};
