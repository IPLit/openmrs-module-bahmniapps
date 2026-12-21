'use strict';

angular.module('bahmni.claims').factory('mantraRdService', ['$q', '$window', 'mantraRdConfig', function ($q, $window, mantraRdConfig) {
    function parseXml (xmlText) {
        var parser = new $window.DOMParser();
        var xml = parser.parseFromString(xmlText, 'text/xml');
        if (xml.getElementsByTagName('parsererror').length) {
            throw new Error('Invalid XML returned by Mantra RD Service.');
        }
        return xml;
    }

    function localName (node) {
        return (node.localName || node.nodeName.split(':').pop()).toLowerCase();
    }

    function findNode (xml, name) {
        var nodes = xml.getElementsByTagName('*');
        var expected = name.toLowerCase();
        for (var i = 0; i < nodes.length; i++) {
            if (localName(nodes[i]) === expected) {
                return nodes[i];
            }
        }
        return null;
    }

    function getAttribute (node, name) {
        if (!node || !node.attributes) {
            return null;
        }
        var expected = name.toLowerCase();
        for (var i = 0; i < node.attributes.length; i++) {
            if (node.attributes[i].name.toLowerCase() === expected) {
                return node.attributes[i].value;
            }
        }
        return null;
    }

    function getInterfaces (responseText) {
        var xml = parseXml(responseText);
        var rdService = findNode(xml, 'RDService');
        if (!rdService) {
            throw new Error('RDService information was not returned by Mantra.');
        }
        var status = getAttribute(rdService, 'status');
        if (!status || status.toUpperCase() !== 'READY') {
            throw new Error('Mantra RD Service is not READY. Status: ' + (status || 'Unknown'));
        }

        var nodes = xml.getElementsByTagName('*');
        var capturePath = null;
        var deviceInfoPath = null;
        for (var i = 0; i < nodes.length; i++) {
            if (localName(nodes[i]) !== 'interface') {
                continue;
            }
            var id = getAttribute(nodes[i], 'id');
            var path = getAttribute(nodes[i], 'path');
            if (!id || !path) {
                continue;
            }
            if (id.toUpperCase() === 'CAPTURE') {
                capturePath = path;
            } else if (id.toUpperCase() === 'DEVICEINFO') {
                deviceInfoPath = path;
            }
        }
        if (!capturePath || !deviceInfoPath) {
            throw new Error('Mantra RD Service did not expose CAPTURE and DEVICEINFO interfaces.');
        }
        return {status: status, capturePath: capturePath, deviceInfoPath: deviceInfoPath, responseXml: responseText};
    }

    function makeUrl (protocol, port, path) {
        var host = mantraRdConfig.host || '127.0.0.1';
        var base = protocol + '://' + host + ':' + port;
        if (!path) {
            return base + '/';
        }
        if (/^https?:\/\//i.test(path)) {
            return path;
        }
        return base + (path.charAt(0) === '/' ? path : '/' + path);
    }

    function xhrRequest (method, url, body, timeoutMs) {
        var deferred = $q.defer();
        var xhr = new $window.XMLHttpRequest();
        xhr.open(method, url, true);
        xhr.timeout = timeoutMs || mantraRdConfig.timeoutMs || 20000;
        xhr.setRequestHeader('Accept', 'text/xml');
        if (body) {
            xhr.setRequestHeader('Content-Type', 'text/xml; charset=UTF-8');
        }
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== 4) {
                return;
            }
            if (xhr.status >= 200 && xhr.status < 300) {
                deferred.resolve(xhr.responseText);
            } else {
                deferred.reject(new Error('RD Service request failed. HTTP status: ' + xhr.status + ' (' + method + ' ' + url + ')'));
            }
        };
        xhr.onerror = function () {
            deferred.reject(new Error('Unable to connect to Mantra RD Service at ' + url + '. Check RD Service, protocol and browser local-network permissions.'));
        };
        xhr.ontimeout = function () {
            deferred.reject(new Error('Mantra RD Service request timed out: ' + url));
        };
        xhr.onabort = function () {
            deferred.reject(new Error('Mantra RD Service request was cancelled.'));
        };
        try {
            xhr.send(body || null);
        } catch (error) {
            deferred.reject(error);
        }
        return deferred.promise;
    }

    function scanOne (protocol, port) {
        var url = makeUrl(protocol, port, mantraRdConfig.discoveryPath || '/');
        return xhrRequest('RDSERVICE', url, null, mantraRdConfig.scanTimeoutMs || 2500)
            .then(function (responseText) {
                var info = getInterfaces(responseText);
                info.protocol = protocol;
                info.port = port;
                info.baseUrl = protocol + '://' + (mantraRdConfig.host || '127.0.0.1') + ':' + port;
                return info;
            })
            .catch(function () {
                // An unavailable port/protocol is expected during a port scan.
                return null;
            });
    }

    function scanRdPorts () {
        var protocols = mantraRdConfig.protocols || ['https'];
        var start = Number(mantraRdConfig.startPort || 11100);
        var end = Number(mantraRdConfig.endPort || 11120);
        var requests = [];
        protocols.forEach(function (protocol) {
            for (var port = start; port <= end; port++) {
                requests.push(scanOne(protocol, port));
            }
        });
        return $q.all(requests).then(function (results) {
            return results.filter(function (result) { return !!result; });
        });
    }

    function discoverDevice () {
        return scanRdPorts().then(function (devices) {
            if (!devices.length) {
                throw new Error('No READY Mantra RD Service found on ports ' +
                    (mantraRdConfig.startPort || 11100) + '-' +
                    (mantraRdConfig.endPort || 11120) +
                    '. Check the RD Service and configured HTTP/HTTPS protocols.');
            }
            // Prefer the configured protocol order, then the lowest port.
            return devices[0];
        });
    }

    function requestOnDevice (device, method, path, body) {
        return xhrRequest(method, makeUrl(device.protocol, device.port, path), body, mantraRdConfig.timeoutMs);
    }

    function getDeviceInfo (device) {
        return requestOnDevice(device, 'DEVICEINFO', device.deviceInfoPath)
            .then(function (responseText) {
                var xml = parseXml(responseText);
                var deviceInfo = findNode(xml, 'DeviceInfo');
                if (!deviceInfo) {
                    throw new Error('Mantra DEVICEINFO response is invalid.');
                }
                return {
                    responseXml: responseText,
                    deviceProvider: getAttribute(deviceInfo, 'dpId'),
                    deviceModel: getAttribute(deviceInfo, 'mi'),
                    serialNumber: getAttribute(deviceInfo, 'srno') || getAttribute(deviceInfo, 'serialNumber'),
                    deviceType: getAttribute(deviceInfo, 'type')
                };
            });
    }

    function base64FromBytes (bytes) {
        var binary = '';
        for (var i = 0; i < bytes.length; i++) {
            binary += String.fromCharCode(bytes[i]);
        }
        return $window.btoa(binary);
    }

    function sha256Base64 (value) {
        if (!$window.crypto || !$window.crypto.subtle || !$window.TextEncoder) {
            return $q.reject(new Error('WADH generation requires browser Web Crypto (crypto.subtle) and TextEncoder. Serve Bahmni over HTTPS or use a supported secure browser context.'));
        }
        var bytes = new $window.TextEncoder().encode(value);
        return $window.crypto.subtle.digest('SHA-256', bytes).then(function (digest) {
            return base64FromBytes(new Uint8Array(digest));
        });
    }

    // Mirrors the exact WADH input construction in the NHCX sample.
    // The sample's MFS100 special case forces F; MFS110 falls through to F.
    function getDeviceTypeForWadh (deviceInfoXml) {
        var deviceType = 'F';
        if (deviceInfoXml.indexOf('EPI1000') !== -1 ||
            deviceInfoXml.indexOf('IRITECH') !== -1 ||
            deviceInfoXml.indexOf('MIS100V2') !== -1 ||
            deviceInfoXml.indexOf('MFS100') !== -1) {
            deviceType = 'I';
        }
        if (deviceInfoXml.indexOf('MFS100') !== -1) {
            deviceType = 'F';
        }
        return deviceType;
    }

    function buildPidOptions (deviceInfoXml) {
        var template = mantraRdConfig.pidOptionsXml;
        if (!template || template.indexOf('{{WADH}}') === -1) {
            return $q.reject(new Error('PID options XML must contain the {{WADH}} placeholder.'));
        }
        var cfg = mantraRdConfig.wadh || {};
        var deviceType = getDeviceTypeForWadh(deviceInfoXml);
        var wadhInput = (cfg.pidVersion || '2.5') + deviceType +
            (cfg.rc || 'Y') + (cfg.lr || 'Y') + (cfg.de || 'N') + (cfg.pfr || 'N');
        return sha256Base64(wadhInput).then(function (wadh) {
            return {
                xml: template.replace(/\{\{WADH\}\}/g, wadh),
                wadh: wadh,
                wadhInput: wadhInput,
                deviceType: deviceType
            };
        });
    }

    function encodeBase64 (text) {
        // UTF-8-safe Base64; supports browsers without TextEncoder.
        if ($window.TextEncoder) {
            return base64FromBytes(new $window.TextEncoder().encode(text));
        }
        return $window.btoa(unescape(encodeURIComponent(text)));
    }

    function captureFingerprint () {
        return discoverDevice().then(function (device) {
            return getDeviceInfo(device).then(function (deviceInfo) {
                return buildPidOptions(deviceInfo.responseXml).then(function (pidOptions) {
                    return requestOnDevice(device, 'CAPTURE', device.capturePath, pidOptions.xml)
                        .then(function (responseText) {
                            var xml = parseXml(responseText);
                            var pidData = findNode(xml, 'PidData');
                            var resp = findNode(xml, 'Resp');
                            if (!pidData || !resp) {
                                throw new Error('Mantra capture response does not contain valid PidData and Resp elements.');
                            }
                            var errorCode = getAttribute(resp, 'errCode');
                            if (errorCode !== '0') {
                                var errorInfo = getAttribute(resp, 'errInfo') || 'Fingerprint capture failed.';
                                throw new Error(errorInfo + ' (RD error code: ' + (errorCode || 'Unknown') + ')');
                            }
                            return {
                                pidData: encodeBase64(responseText),
                                deviceInfo: deviceInfo,
                                endpoint: device.baseUrl,
                                port: device.port,
                                protocol: device.protocol,
                                deviceTypeForWadh: pidOptions.deviceType,
                                wadh: pidOptions.wadh,
                                wadhInput: pidOptions.wadhInput,
                                pidOptionsXml: pidOptions.xml
                            };
                        });
                });
            });
        });
    }

    return {
        scanRdPorts: scanRdPorts,
        discoverDevice: discoverDevice,
        getDeviceInfo: getDeviceInfo,
        captureFingerprint: captureFingerprint,
        buildPidOptions: buildPidOptions
    };
}]);
