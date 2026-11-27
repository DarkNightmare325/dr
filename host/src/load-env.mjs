// A Windows SCM-managed Host receives its complete, DPAPI-protected
// runtime configuration from the service supervisor. Never load a developer
// or interactive user's .env file in that service identity.
if (process.env.DR_HOST_SERVICE_MODE !== '1') {
  try {
    process.loadEnvFile('.env');
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
}
