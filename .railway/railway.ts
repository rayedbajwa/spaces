import { defineRailway, github, project, service, volume } from "railway/iac";

// The settings of the hosted web service, which railway.json held before.
// `partial` limits this file to what it lists: Postgres, Phoenix and the project
// workers, which Spaces creates itself, are not managed here and must stay out.
// Self-hosting does not need this file: Dockerfile.web starts the same command.
export const partial = "spaces";

export default defineRailway(() => {
  const spaces = service("spaces", {
    source: github("rayedbajwa/spaces", { branch: "main", checkSuites: false }),
    // Which Dockerfile is set by the RAILWAY_DOCKERFILE_PATH variable (Dockerfile.web).
    build: { buildEnvironment: "V3", builder: "DOCKERFILE" },
    start: "bun run src/standalone.ts",
    healthcheck: "/health",
    healthcheckTimeout: 120,
    replicas: { "us-east4-eqdc4a": 1 },
    deploy: { limitOverride: { containers: { cpu: 8, memoryBytes: 4000000000 } } },
    domains: [{ domain: "spacesos.dev", port: 3000 }, { domain: "spacesos.io", port: 3000 }],
    // Uploads and run files. Without this line, applying the file detaches the volume.
    volumeMounts: { "/data": volume("spaces-data", { region: "us-east4-eqdc4a", sizeMB: 5000 }) },
  });

  return project("spaces", {
    // Variables and secrets stay in Railway.
    variables: { managed: false },
    resources: [spaces],
  });
});
