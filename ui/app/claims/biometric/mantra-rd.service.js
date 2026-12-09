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
        return (node.localName ||
            node.nodeName.split(':').pop()).toLowerCase();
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
        if (!node) {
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

    function endpoint (path) {
        if (/^https?:\/\//i.test(path)) {
            return path;
        }

        return mantraRdConfig.baseUrl.replace(/\/$/, '') +
            (path.charAt(0) === '/' ? path : '/' + path);
    }

    function request (method, path, body) {
        var deferred = $q.defer();
        var xhr = new $window.XMLHttpRequest();

        xhr.open(method, endpoint(path), true);
        xhr.timeout = mantraRdConfig.timeoutMs || 20000;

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
                deferred.reject(new Error(
                    'Mantra RD Service request failed. HTTP status: ' +
                    xhr.status
                ));
            }
        };

        xhr.onerror = function () {
            deferred.reject(new Error(
                'Unable to connect to Mantra RD Service at ' +
                mantraRdConfig.baseUrl +
                '. Check that the RD Service is running.'
            ));
        };

        xhr.ontimeout = function () {
            deferred.reject(new Error(
                'Mantra RD Service request timed out.'
            ));
        };

        xhr.onabort = function () {
            deferred.reject(new Error(
                'Mantra RD Service request was cancelled.'
            ));
        };

        try {
            xhr.send(body || null);
        } catch (error) {
            deferred.reject(error);
        }

        return deferred.promise;
    }

    function discoverDevice () {
        return request('RDSERVICE', mantraRdConfig.discoveryPath || '/')
            .then(function (responseText) {
                var xml = parseXml(responseText);
                var rdService = findNode(xml, 'RDService');

                if (!rdService) {
                    throw new Error(
                        'RDService information was not returned by Mantra.'
                    );
                }

                var status = getAttribute(rdService, 'status');

                if (!status ||
                    status.toUpperCase() !== 'READY') {
                    throw new Error(
                        'Mantra RD Service is not READY. Status: ' +
                        (status || 'Unknown')
                    );
                }

                var interfaces = xml.getElementsByTagName('*');
                var capturePath = null;
                var deviceInfoPath = null;

                for (var i = 0; i < interfaces.length; i++) {
                    if (localName(interfaces[i]) !== 'interface') {
                        continue;
                    }

                    var id = getAttribute(interfaces[i], 'id');
                    var path = getAttribute(interfaces[i], 'path');

                    if (!id || !path) {
                        continue;
                    }

                    if (id.toUpperCase() === 'CAPTURE') {
                        capturePath = path;
                    }

                    if (id.toUpperCase() === 'DEVICEINFO') {
                        deviceInfoPath = path;
                    }
                }

                if (!capturePath || !deviceInfoPath) {
                    throw new Error(
                        'Mantra RD Service did not expose CAPTURE and DEVICEINFO interfaces.'
                    );
                }

                return {
                    capturePath: capturePath,
                    deviceInfoPath: deviceInfoPath
                };
            });
    }

    function getDeviceInfo (path) {
        return request('DEVICEINFO', path).then(function (responseText) {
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

    function encodeBase64 (xmlText) {
        var bytes = new $window.TextEncoder().encode(xmlText);
        var binary = '';
        for (var i = 0; i < bytes.length; i++) {
            binary += String.fromCharCode(bytes[i]);
        }
        return $window.btoa(binary);
    }

    function captureFingerprint () {
        if (!mantraRdConfig.pidOptionsXml || !mantraRdConfig.pidOptionsXml.trim()) {
            return $q.reject(new Error(
                'Mantra PID options XML is not configured. ' +
                'Add the approved NHCX fingerprint PidOptions XML to MANTRA_RD_CONFIG.'
            ));
        }

        return discoverDevice().then(function (device) {
            return getDeviceInfo(device.deviceInfoPath).then(function (deviceInfo) {
                return request('CAPTURE', device.capturePath, mantraRdConfig.pidOptionsXml).then(function (responseText) {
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
                        // NHCX sample integration Base64-encodes
                        // the RD response XML before sending it.
                        pidData: encodeBase64(responseText),
                        deviceInfo: deviceInfo
                    };
                });
            });
        });
    }

    return {
        discoverDevice: discoverDevice,
        getDeviceInfo: getDeviceInfo,
        captureFingerprint: captureFingerprint
    };
}]);
