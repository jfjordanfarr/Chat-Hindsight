import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Mocha from 'mocha';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function run(): Promise<void> {
  const mocha = new Mocha({ ui: 'bdd', color: true });
  mocha.addFile(path.resolve(__dirname, 'materialize.test.js'));

  return new Promise((resolve, reject) => {
    mocha.run((failures) => {
      if (failures > 0) {
        reject(new Error(`${failures} tests failed.`));
      } else {
        resolve();
      }
    });
  });
}
