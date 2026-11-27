// Unit tests must never opt into the destructive PostgreSQL integration suite.
// That suite is run only by the dedicated test:postgres script with explicit
// DR_RUN_POSTGRES_TESTS=1 and DR_PG_DISPOSABLE_CONFIRM=YES opt-ins.
import './load-env.mjs';

delete process.env.DR_RUN_POSTGRES_TESTS;
delete process.env.DR_PG_DISPOSABLE_CONFIRM;
