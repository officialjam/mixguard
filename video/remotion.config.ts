import { existsSync } from 'node:fs';
import { Config } from '@remotion/cli/config';

Config.setVideoImageFormat('jpeg');
Config.setOverwriteOutput(true);
Config.setCodec('h264');
Config.setCrf(18);
// Use the system Chrome when Remotion's own headless shell can't be downloaded (e.g. sandboxes).
if (existsSync('/usr/bin/google-chrome')) {
  Config.setBrowserExecutable('/usr/bin/google-chrome');
  Config.setChromiumOpenGlRenderer('swangle');
}
