/**
 * Read load: members open DEMS, browse the event list, open events, look at
 * participants and comments, now and then their profile and the polls.
 * Every virtual user is an own member (load-<n>).
 *
 *   k6 run loadtest/browse.js                      # 50 members, ~4 min
 *   k6 run -e VUS=200 -e PROFILE=stress loadtest/browse.js
 *   k6 run -e PROFILE=spike loadtest/browse.js     # everyone at once
 *   k6 run -e PROFILE=soak -e DURATION=2h loadtest/browse.js
 *   k6 run -e THINK=0 loadtest/browse.js           # no pauses: pure throughput
 */
import { group } from 'k6';
import { login, vuAccount, openApp, stagesFor, envNumber } from './lib/dems.js';
import { browseRound } from './lib/flows.js';

const VUS = envNumber('VUS', 50);
const PROFILE = __ENV.PROFILE || 'load';

export const options = {
    noCookiesReset: true,
    scenarios: {
        browse: { executor: 'ramping-vus', startVUs: 0, stages: stagesFor(PROFILE, VUS), gracefulRampDown: '30s' }
    },
    thresholds: {
        http_req_failed: ['rate<0.01'],
        'http_req_duration{kind:api}': ['p(95)<500', 'p(99)<1500'],
        'http_req_duration{kind:static}': ['p(95)<300'],
        checks: ['rate>0.99']
    }
};

let started = false;

export default function () {
    if (!started) {
        login(vuAccount());
        group('first visit', openApp);
        started = true;
    }
    browseRound();
}
