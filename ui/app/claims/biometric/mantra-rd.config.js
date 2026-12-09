'use strict';

angular.module('bahmni.claims').constant('mantraRdConfig', {
    baseUrl: 'http://127.0.0.1:11100',
    discoveryPath: '/',
    timeoutMs: 20000,
    pidOptionsXml: [
        '<PidOptions ver="1.0" env="P">',
        '  <Opts fCount="1" fType="2" iCount="0" pCount="0" format="0" pidVer="2.0" timeout="15000" wadh="" posh="UNKNOWN" env="PP"/>',
        '</PidOptions>'
    ].join('')
});
