import "./services/api.js";

// The first migration keeps the existing single-file UI intact.
// New code should import api from ./services/api.js instead of using
// google.script.run. The compatibility layer can then be deleted.
