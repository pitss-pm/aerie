// A full /api/aerie/overview fixture matching the deployed live bar example.
import type { Overview } from "../hooks/useSystemOverview";

export function makeBarOverview(overrides: Partial<Overview> = {}): Overview {
  return {
    node: "homeserver",
    mesh: true,
    settling: false,
    failure_timeout: 6,
    nodes: [
      {
        id: "homeserver",
        self: true,
        up: 2014,
        seen: 0,
        weight: 32,
        mem_budget: 5e9,
        load: {
          cores: 8,
          cpu: 18.4,
          own: 16.2,
          net_in: 600_000,
          net_out: 10_300_000,
          disk_read: 0,
          disk_write: 31_000,
          mem_used: 747e6,
          pressure: false,
          upload: 0,
          received: 418e6,
          sent: 326e6,
          disk_total: 200e9,
          disk_free: 6e9,
          cameras: { a: 600_000, b: 0 },
        },
      },
    ],
    cameras: [],
    storage: {
      type: "gdrive",
      name: "Google Drive",
      total: 5.5e12,
      used: 110e9,
      recordings: 748,
      bytes: 1,
      queued: 1,
      failures: 0,
    },
    uploads: {},
    pool_version: 6,
    discovery: { auto: false, found: 0, added: 0 },
    ...overrides,
  };
}
