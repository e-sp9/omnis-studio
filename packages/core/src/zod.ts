import { z } from "zod";

// Every schema in core is built from this `z`. zod 4 probes `new Function`
// when an object schema is constructed, and a CSP without 'unsafe-eval'
// reports that probe as a violation even though zod catches it. The probe is
// skipped only if `jitless` is set before the first schema exists, so the
// config lives in the module that hands out `z`.
z.config({ jitless: true });

export { z };
