import { defineRailway, github, preserve, project, service, volume } from 'railway/iac';

export default defineRailway(() => {
  const worldData = volume('world-data', { region: 'iad', sizeMB: 1024 });
  const georoids = service('Georoids', {
    source: github('jsolly/GeoRoids', { branch: 'main' }),
    build: {
      builder: 'RAILPACK',
      buildEnvironment: 'V3',
      // Railway cannot be pinned; this is a release production has built with, bumped when
      // convenient, which CI's railpack-build lane builds. Move it with scripts/railpack-build.sh.
      // railpack.json keeps .mise.toml and mise.lock out of the build; .nvmrc pins Node.
      railpackVersion: '0.46.1',
    },
    deploy: {
      // Runs `node --import tsx server.ts` on Railpack's installed Node, never through a version manager's shims.
      startCommand: 'bash scripts/railway-start.sh',
      healthcheckPath: '/health',
      healthcheckTimeout: 300,
      drainingSeconds: 30,
      multiRegionConfig: {
        iad: { numReplicas: 1 },
      },
      runtime: 'V2',
      useLegacyStacker: false,
      ipv6EgressEnabled: false,
    },
    // Preserve Railway-managed values without copying them into source.
    env: {
      DEPLOY_TRIGGER: preserve(),
      NODE_ENV: preserve(),
      TODOIST_API_TOKEN: preserve(),
      GEOROIDS_WORLD_PATH: '/data/world.sqlite',
    },
    volumeMounts: { '/data': worldData },
    // Generated *.up.railway.app domains remain platform-managed. The
    // importer intentionally omits them; there are no custom domains here.
  });

  return project('GeoRoids', {
    resources: [worldData, georoids],
  });
});
