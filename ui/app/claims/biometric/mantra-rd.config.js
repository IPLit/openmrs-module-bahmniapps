'use strict';

angular.module('bahmni.claims').constant('mantraRdConfig', {
    host: '127.0.0.1',
    protocols: ['https', 'http'],
    startPort: 11100,
    endPort: 11120,
    discoveryPath: '/',
    scanTimeoutMs: 2500,
    timeoutMs: 20000,

    // This is the PID options structure already present in your project.
    // The NHCX sample calculates WADH but omits the InputXml construction.
    // We therefore preserve your current XML and insert the calculated WADH.
    // NHCX must still confirm that the remaining attributes are correct.
    pidOptionsXml: [
        '<PidOptions ver="1.0" env="PP">',
        '  <Opts fCount="1" fType="2" iCount="0" pCount="0" format="0" pidVer="2.0" timeout="15000" wadh="{{WADH}}" posh="UNKNOWN" env="PP"/>',
        '</PidOptions>'
    ].join(''),

    // Values taken from the NHCX-provided sample.
    wadh: {
        pidVersion: '2.5',
        rc: 'Y',
        lr: 'Y',
        de: 'N',
        pfr: 'N'
    }
});
