'use strict';

angular.module('bahmni.claims').controller('PmjayWorkflowController',
    ['$scope', '$stateParams', '$interval', 'pmjayService', 'mantraRdService', function ($scope, $stateParams, $interval, pmjayService, mantraRdService) {
        $scope.packages = [];
        $scope.documents = {
            preauth: [],
            enhancement: [],
            finalClaim: []
        };
        $scope.model = {
            patientUuid: $stateParams.patientUuid,
            schemeCode: 'PMJAY',
            documentMetadata: [],
            items: [],
            totalAmount: 0
        };

        $scope.preAuthResolution = {
            visible: false,
            status: null,
            reasons: [],
            rawResponse: null,
            lastCorrelationId: null
        };

        $scope.lastSubmittedStage = null;
        $scope.billingEditor = {
            newItem: {}
        };
        $scope.biometricBusy = false;
        $scope.biometricModes = {
            PREAUTH: 'FINGERPRINT',
            DISCHARGE: 'FINGERPRINT'
        };
        $scope.biometric = {authMode: 'FINGERPRINT', process: 'PREAUTH'};
        $scope.biometricProofs = {};
        $scope.busy = false;
        $scope.packageError = null;
        $scope.actionError = null;
        $scope.actionMessage = null;
        $scope.biometricConfig = {
            captureMode: 'RD_SERVICE',
            deviceAvailable: false,
            deviceInfo: null
        };
        $scope.exemptions = {
            PREAUTH: {
                reason: '',
                patientSigned: false,
                hospitalRepresentative: '',
                hospitalSigned: false,
                file: null
            },
            DISCHARGE: {
                reason: '',
                patientSigned: false,
                hospitalRepresentative: '',
                hospitalSigned: false,
                file: null
            }
        };

        function getParentContext () {
            var context = $scope.$parent;
            while (context) {
                if (context.patient ||
                    context.patientUuid ||
                    context.selectedVisitUuid ||
                    context.getPatientAttribute) {
                    return context;
                }
                context = context.$parent;
            }
            return $scope.$parent || {};
        }

        function getCurrentPatient () {
            var context = getParentContext();
            return $scope.patient || context.patient || null;
        }

        function syncContext () {
            var context = getParentContext();
            var patient = getCurrentPatient();
            $scope.patient = patient;
            $scope.model.patientUuid =
                ($stateParams && $stateParams.patientUuid) ||
                (patient && patient.uuid) || context.patientUuid || $scope.model.patientUuid || null;

            $scope.model.visitUuid = context.selectedVisitUuid || null;
            if (patient && $scope.getAbhaNumber) {
                $scope.model.abhaId = $scope.getAbhaNumber(patient) || null;
            }

            if ($scope.getPatientAttribute) {
                $scope.model.policyNumber = $scope.getPatientAttribute('Insurance Number') || null;
                $scope.model.payerName = $scope.getPatientAttribute('Insurance Company Name') || null;
            }

            $scope.model.schemeCode = 'PMJAY';
            return patient;
        }

        var parentContext = getParentContext();

        $scope.$watch(function () {
            return getCurrentPatient();
        }, function (patient) {
            if (!patient) {
                return;
            }

            syncContext();
        });

        $scope.$watch(function () {
            return $stateParams && $stateParams.patientUuid;
        }, function () {
            syncContext();
        });

        $scope.$watch(function () {
            return parentContext.selectedVisitUuid;
        }, function (visitUuid, oldValue) {
            $scope.model.visitUuid = visitUuid || null;

            if (oldValue !== visitUuid) {
                $scope.biometricProofs = {};

                $scope.model.biometricAuthId = null;
                $scope.model.biometricExemptionId = null;

                $scope.biometricResult = null;
                $scope.biometricVerified = false;
                $scope.biometricMessage = null;
                $scope.biometricError = null;

                $scope.biometric.pidData = null;
                $scope.biometric.aadhaarNumber = null;
                $scope.biometric.mobileNumber = null;

                $scope.faceQrUrl = null;
                $scope.faceCaptureResult = null;
            }
        });

        $scope.searchPackages = function () {
            if ($scope.packageBusy) {
                return;
            }

            $scope.packageBusy = true;
            $scope.packageError = null;
            $scope.packages = [];
            return pmjayService.packages($scope.packageQuery, $scope.specialtyCode).then(function (response) {
                $scope.packages = response.data || [];
                return response;
            }).catch(function (error) {
                $scope.packageError = (error.data && (error.data.message || error.data.error)) || 'Unable to retrieve PM-JAY packages';
                throw error;
            }).finally(function () {
                $scope.packageBusy = false;
            });
        };

        $scope.selectPackage = function (pkg) {
            $scope.selectedPackage = pkg;
            $scope.model.packageCode = pkg.packageCode;
            $scope.model.packageName = pkg.packageName;
            $scope.model.packageRate = pkg.packageRate;
        };

        $scope.checkEligibility = function () {
            syncContext();
            if (!$scope.model.patientUuid) {
                $scope.actionError = 'Patient information is required.';
                return;
            }

            if (!$scope.model.visitUuid) {
                $scope.actionError = 'Please select a visit.';
                return;
            }

            $scope.actionError = null;
            var request = angular.copy($scope.model);
            request.biometricAuthId = null;
            request.biometricExemptionId = null;
            return submit(pmjayService.coverageEligibility(request));
        };

        $scope.loadPreviousCoverage = function () {
            syncContext();

            if (!$scope.model.patientUuid) {
                $scope.actionError = 'Patient information is required.';
                return;
            }

            return submit(pmjayService.coverage($scope.model.patientUuid));
        };

        $scope.submitPreauth = function () {
            $scope.lastSubmittedStage = 'PREAUTH';
            recalculateBillingTotal();
            return submitWithProof('PREAUTH', pmjayService.preauthorize, $scope.documents.preauth);
        };

        $scope.submitEnhancement = function () {
            $scope.lastSubmittedStage = 'ENHANCEMENT';
            recalculateBillingTotal();
            return submitWithProof('PREAUTH', pmjayService.enhance, $scope.documents.enhancement);
        };

        $scope.submitClaim = function () {
            $scope.lastSubmittedStage = 'FINAL_CLAIM';
            recalculateBillingTotal();
            return submitWithProof('DISCHARGE', pmjayService.submitClaim, $scope.documents.finalClaim);
        };

        $scope.startBiometric = function (process, patient) {
            if ($scope.biometricBusy || $scope.busy) {
                return;
            }

            if (process !== 'PREAUTH' && process !== 'DISCHARGE') {
                $scope.biometricError = 'Invalid biometric process.';
                return;
            }

            patient = patient || $scope.patient || $scope.$parent.patient;
            syncContext();
            var authMode = $scope.biometricModes[process];
            var patientUuid = $scope.model.patientUuid;
            var abhaNumber = patient && $scope.getAbhaNumber
                ? $scope.getAbhaNumber(patient)
                : $scope.model.abhaId;

            var payerName = $scope.model.payerName;
            if (!patientUuid) {
                $scope.biometricError = 'Patient information is not available.';
                return;
            }
            if (!$scope.model.visitUuid) {
                $scope.biometricError = 'Please select a visit first.';
                return;
            }

            if (!authMode) {
                $scope.biometricError = 'Please select an authentication mode.';
                return;
            }

            if (!abhaNumber) {
                $scope.biometricError = 'Patient ABHA Number is not available.';
                return;
            }

            $scope.biometric.process = process;
            $scope.biometric.authMode = authMode;
            $scope.biometricResult = null;
            $scope.biometricVerified = false;
            $scope.biometric.pidData = null;
            $scope.biometric.aadhaarNumber = null;
            $scope.biometric.mobileNumber = null;
            $scope.biometric.captureStatus = 'NOT_STARTED';
            $scope.biometric.isSimulated = false;
            $scope.faceQrUrl = null;
            $scope.faceCaptureResult = null;
            $scope.biometricError = null;
            $scope.biometricMessage = null;
            $scope.biometricCaptureMessage = null;

            var request = {
                patientUuid: patientUuid,
                visitUuid: $scope.model.visitUuid,
                abhaNumber: abhaNumber,
                payerName: payerName || null,
                payerCode: null,
                process: process,
                authMode: authMode
            };

            $scope.biometricBusy = true;
            return pmjayService.biometricInit(request).then(function (response) {
                $scope.biometricResult = response.data;
                if (response.data && response.data.qrUrl) {
                    $scope.faceQrUrl = response.data.qrUrl;
                }
                return response;
            }).catch(function (error) {
                showBiometricError(error);
                throw error;
            }).finally(function () {
                $scope.biometricBusy = false;
            });
        };

        $scope.captureBiometric = function (type) {
            if ($scope.biometricBusy || $scope.busy) {
                return;
            }

            $scope.biometricError = null;
            $scope.biometricCaptureMessage = null;

            if (type !== 'FINGERPRINT') {
                $scope.biometricError =
                    'The connected Mantra MFS110 supports fingerprint capture only.';
                return;
            }

            if (!$scope.biometricResult ||
                !$scope.biometricResult.transactionId) {
                $scope.biometricError =
                    'Start PM-JAY biometric authentication before capturing a fingerprint.';
                return;
            }

            if ($scope.biometric.authMode !== 'FINGERPRINT') {
                $scope.biometricError =
                    'The active authentication transaction is not configured for fingerprint.';
                return;
            }

            $scope.biometric.pidData = null;
            $scope.biometric.captureStatus = 'CAPTURING';
            $scope.biometric.isSimulated = false;
            $scope.biometricConfig.deviceAvailable = false;
            $scope.biometricConfig.deviceInfo = null;
            $scope.biometricBusy = true;

            return mantraRdService.captureFingerprint().then(function (result) {
                if (!result || !result.pidData) {
                    throw new Error(
                        'Mantra did not return fingerprint PID data.'
                    );
                }

                $scope.biometric.pidData = result.pidData;
                $scope.biometric.captureStatus = 'CAPTURED';

                $scope.biometricConfig.deviceAvailable = true;
                $scope.biometricConfig.deviceInfo = result.deviceInfo;
                $scope.biometricConfig.rdDiagnostics = {
                    endpoint: result.endpoint,
                    port: result.port,
                    protocol: result.protocol,
                    deviceTypeForWadh: result.deviceTypeForWadh,
                    wadh: result.wadh,
                    wadhInput: result.wadhInput
                };

                $scope.biometricCaptureMessage =
                    'Fingerprint captured successfully. Please verify the beneficiary.';

                return result;
            }).catch(function (error) {
                $scope.biometric.pidData = null;
                $scope.biometric.captureStatus = 'FAILED';
                $scope.biometricConfig.deviceAvailable = false;
                $scope.biometricCaptureMessage = null;
                $scope.biometricError = error.message || 'Unable to capture fingerprint using Mantra RD Service.';
                throw error;
            }).finally(function () {
                $scope.biometricBusy = false;
            });
        };

        $scope.scanMantraDevice = function () {
            if ($scope.biometricBusy || $scope.busy) {
                return;
            }
            $scope.biometricError = null;
            $scope.biometricMessage = 'Scanning Mantra RD Service ports...';
            return mantraRdService.scanRdPorts().then(function (devices) {
                $scope.rdScanResults = devices;
                if (!devices.length) {
                    $scope.biometricError = 'No READY Mantra RD Service found on the configured ports/protocols.';
                    $scope.biometricMessage = null;
                    return devices;
                }
                $scope.biometricMessage = 'Found ' + devices.length + ' READY RD Service endpoint(s).';
                return devices;
            }).catch(function (error) {
                $scope.biometricMessage = null;
                $scope.biometricError = error.message || 'Unable to scan Mantra RD Service.';
                throw error;
            });
        };

        $scope.checkFaceCapture = function () {
            if ($scope.biometricBusy || $scope.busy) {
                return;
            }

            if (!$scope.biometricResult || !$scope.biometricResult.transactionId) {
                $scope.biometricError = 'Start face authentication first.';
                return;
            }

            $scope.biometricBusy = true;
            $scope.biometricError = null;
            $scope.biometricMessage = null;

            var transactionId = $scope.biometricResult.transactionId;
            return pmjayService.facePidStatus(transactionId).then(function (response) {
                var result = response.data;
                $scope.faceCaptureResult = result;
                if (result && result.status === 'SUCCESS') {
                    $scope.biometricMessage = 'Face capture completed. Proceed with verification.';
                } else if (result && result.status === 'PENDING') {
                    $scope.biometricMessage = 'Face capture is still pending. Please check again.';
                } else {
                    $scope.biometricError = result && result.message
                        ? result.message
                        : 'Face capture has not completed successfully.';
                }
                return response;
            }).catch(function (error) {
                $scope.biometricError = error.data && error.data.message
                    ? error.data.message
                    : error.message
                    || 'Unable to check face capture status.';
                throw error;
            }).finally(function () {
                $scope.biometricBusy = false;
            });
        };

        $scope.verifyBiometric = function () {
            if ($scope.biometricBusy || $scope.busy) {
                return;
            }
            syncContext();
            if (!$scope.model.visitUuid) {
                $scope.biometricError = 'Please select a visit first.';
                return;
            }
            if (!$scope.biometricResult ||
                !$scope.biometricResult.transactionId) {
                $scope.biometricError = 'Start biometric authentication first.';
                return;
            }

            var process = $scope.biometric.process;
            var authMode = $scope.biometricModes[process];
            if (!process || !authMode) {
                $scope.biometricError = 'Invalid biometric process or authentication mode.';
                return;
            }
            $scope.biometric.authMode = authMode;
            if (authMode !== 'FACE_AUTH' && !$scope.biometric.pidData) {
                $scope.biometricError = 'Biometric PID data is required.';
                return;
            }

            if (authMode === 'FACE_AUTH' && (!$scope.faceCaptureResult || $scope.faceCaptureResult.status !== 'SUCCESS')) {
                $scope.biometricError = 'Complete face capture successfully before verification.';
                return;
            }

            $scope.biometricBusy = true;
            $scope.biometricError = null;
            $scope.biometricMessage = null;
            var payload = {
                transactionId: $scope.biometricResult.transactionId
            };

            if (authMode === 'FACE_AUTH') {
                payload.aadhaarNumber = $scope.biometric.aadhaarNumber;
                payload.mobileNumber = $scope.biometric.mobileNumber;
            } else {
                if (!$scope.biometric.pidData) {
                    $scope.biometricError = 'Biometric PID data is required.';
                    return;
                }

                payload.pidData = $scope.biometric.pidData;
            }
            return pmjayService.verifyBiometric(payload).then(function (response) {
                var result = response.data;
                if (!result || !result.id) {
                    throw new Error('Biometric verification did not return an authentication ID.');
                }
                $scope.biometricProofs[process] = result.id;
                delete $scope.biometricProofs[process + '_EXEMPTION'];
                $scope.model.biometricAuthId = result.id;
                $scope.model.biometricExemptionId = null;
                $scope.biometricVerified = true;
                $scope.biometricMessage = process + ' biometric authentication successful.';
                return response;
            }).catch(function (error) {
                $scope.biometricVerified = false;
                showBiometricError(error);
                throw error;
            }).finally(function () {
                $scope.biometricBusy = false;
            });
        };

        $scope.uploadExemption = function (process) {
            if ($scope.biometricBusy || $scope.busy) {
                return;
            }

            if (process !== 'PREAUTH' && process !== 'DISCHARGE') {
                $scope.biometricError = 'Invalid exemption process.';
                return;
            }

            syncContext();
            var exemption = $scope.exemptions[process];
            if (!$scope.model.patientUuid) {
                $scope.biometricError = 'Patient information is required.';
                return;
            }

            if (!$scope.model.visitUuid) {
                $scope.biometricError = 'Please select a visit.';
                return;
            }
            if (!exemption || !exemption.reason || !exemption.reason.trim()) {
                $scope.biometricError = 'Please enter the exemption reason.';
                return;
            }

            if (!exemption.patientSigned) {
                $scope.biometricError = 'Patient signature is required.';
                return;
            }

            if (!exemption.hospitalRepresentative || !exemption.hospitalRepresentative.trim()) {
                $scope.biometricError = 'Please enter the hospital representative.';
                return;
            }

            if (!exemption.hospitalSigned) {
                $scope.biometricError = 'Hospital representative signature is required.';
                return;
            }

            if (!exemption.file) {
                $scope.biometricError = 'Please attach the exemption supporting document.';
                return;
            }

            var data = {
                patientUuid: $scope.model.patientUuid,
                visitUuid: $scope.model.visitUuid,
                process: process,
                reason: exemption.reason.trim(),
                patientSigned: true,
                hospitalRepresentative: exemption.hospitalRepresentative.trim(),
                hospitalSigned: true
            };

            $scope.biometricBusy = true;
            $scope.biometricError = null;
            $scope.biometricMessage = null;
            return pmjayService.uploadBiometricExemption(data, exemption.file).then(function (response) {
                var id = response.data && response.data.id;
                if (!id) {
                    throw new Error('Exemption response did not contain an ID.');
                }

                $scope.biometricProofs[process + '_EXEMPTION'] = id;
                delete $scope.biometricProofs[process];
                $scope.model.biometricAuthId = null;
                $scope.model.biometricExemptionId = id;
                $scope.biometric.process = process;
                $scope.biometricMessage = process + ' biometric exemption recorded successfully.';
                return response;
            }).catch(function (error) {
                showBiometricError(error);
                throw error;
            }).finally(function () {
                $scope.biometricBusy = false;
            });
        };

        $scope.setExemptionFile = function (element, process) {
            $scope.$apply(function () {
                $scope.exemptions[process].file = element.files && element.files[0] ? element.files[0] : null;
            });
        };

        $scope.addFiles = function (element, stage) {
            var files = Array.prototype.slice.call(element.files || []);

            $scope.$apply(function () {
                $scope.documents[stage] = files;
            });
        };

        function toAmount (value) {
            var amount = Number(value);
            return isFinite(amount) ? amount : 0;
        }

        function recalculateBillingTotal () {
            var items = $scope.model.items || [];

            angular.forEach(items, function (item) {
                item.price = toAmount(item.price);
                item.quantity = toAmount(item.quantity);
                item.amount = Number((item.price * item.quantity).toFixed(2));
            });

            $scope.model.totalAmount = Number(
                items.reduce(function (total, item) {
                    return total + toAmount(item.amount);
                }, 0).toFixed(2)
            );
        }

        $scope.addBillingItem = function () {
            var item = $scope.billingEditor.newItem || {};
            if (!item.serviceName || !item.serviceName.trim()) {
                $scope.actionError = 'Please enter the billing item name.';
                return;
            }
            if (toAmount(item.price) < 0 || toAmount(item.quantity) <= 0) {
                $scope.actionError = 'Enter a valid price and quantity.';
                return;
            }

            var price = toAmount(item.price);
            var quantity = toAmount(item.quantity);

            $scope.model.items.push({
                serviceCode: item.serviceCode || 'other-charges',
                serviceName: item.serviceName.trim(),
                billablePeriodStart: $scope.model.billablePeriodStart || null,
                billablePeriodEnd: $scope.model.billablePeriodEnd || null,
                price: price,
                quantity: quantity,
                amount: Number((price * quantity).toFixed(2))
            });

            $scope.billingEditor.newItem = {};
            $scope.actionError = null;
            recalculateBillingTotal();
        };

        $scope.removeBillingItem = function (index) {
            if (index < 0 || index >= $scope.model.items.length) {
                return;
            }

            $scope.model.items.splice(index, 1);
            recalculateBillingTotal();
        };

        $scope.updateBillingItem = function (item) {
            if (!item) {
                return;
            }

            item.price = toAmount(item.price);
            item.quantity = toAmount(item.quantity);
            item.amount = Number(
                (item.price * item.quantity).toFixed(2)
            );

            recalculateBillingTotal();
        };

        $scope.getBillingTotal = function () {
            recalculateBillingTotal();
            return $scope.model.totalAmount;
        };

        function extractFailureReasons (response) {
            var reasons = [];
            if (!response) {
                return reasons;
            }

            function addReason (value) {
                if (!value) {
                    return;
                }

                if (angular.isString(value)) {
                    reasons.push(value);
                    return;
                }

                if (angular.isArray(value)) {
                    angular.forEach(value, addReason);
                    return;
                }

                if (angular.isObject(value)) {
                    var message = value.message ||
                        value.reason ||
                        value.description ||
                        value.details ||
                        value.display;

                    if (message) {
                        reasons.push(message);
                    }
                }
            }

            // Common response shapes. The raw payer response is retained
            // separately so that an unrecognised shape is not discarded.
            addReason(response.error);
            addReason(response.message);
            addReason(response.reason);
            addReason(response.reasons);
            addReason(response.errors);
            addReason(response.errorDetails);
            addReason(response.failureReason);
            addReason(response.statusReason);

            if (response.response) {
                addReason(response.response.error);
                addReason(response.response.message);
                addReason(response.response.reason);
                addReason(response.response.errors);
            }

            return reasons.filter(function (value, index, array) {
                return value && array.indexOf(value) === index;
            });
        }

        function updatePreauthResolution (response) {
            if (!response) {
                return;
            }

            var state = (
                response.claimState ||
                response.requestState ||
                response.status ||
                ''
            ).toString().toUpperCase();

            var failed = state === 'ERROR' ||
                state === 'REJECTED' ||
                state === 'FAILED' ||
                state === 'DENIED';

            $scope.preAuthResolution.rawResponse = response;
            $scope.preAuthResolution.status = state;
            $scope.preAuthResolution.reasons = extractFailureReasons(response);
            $scope.preAuthResolution.lastCorrelationId =
                response.correlationId || $scope.preAuthResolution.lastCorrelationId;

            $scope.preAuthResolution.visible = failed;

            if (failed) {
                $scope.actionMessage = null;
                $scope.actionError = 'Preauthorization requires attention. Review the payer response below.';
            }
        }

        $scope.openPreauthResolution = function () {
            $scope.preAuthResolution.visible = true;
            $scope.activeStage = 'preauth';
        };

        $scope.clearPreauthResolution = function () {
            $scope.preAuthResolution.visible = false;
            $scope.preAuthResolution.reasons = [];
            $scope.preAuthResolution.rawResponse = null;
            $scope.preAuthResolution.status = null;
        };

        function submit (promise) {
            if ($scope.busy) {
                return;
            }

            $scope.busy = true;
            $scope.error = null;
            $scope.actionError = null;

            return promise.then(function (response) {
                $scope.result = response.data;

                if ($scope.lastSubmittedStage === 'PREAUTH') {
                    updatePreauthResolution(response.data);
                }

                if (response.data && response.data.correlationId) {
                    poll(response.data.correlationId);
                }

                return {
                    success: true,
                    data: response.data
                };
            }).catch(function (error) {
                var message = (error.data &&
                        (error.data.error || error.data.message)) ||
                    error.message ||
                    'PM-JAY request failed';

                $scope.error = message;
                $scope.actionError = message;

                if ($scope.lastSubmittedStage === 'PREAUTH') {
                    updatePreauthResolution(error.data || {
                        message: message
                    });
                }

                return {
                    success: false,
                    error: error
                };
            }).finally(function () {
                $scope.busy = false;
            });
        }

        function poll (correlationId) {
            var attempts = 0;
            var maxAttempts = 30;
            var timer = $interval(function () {
                attempts++;
                pmjayService.tracking(correlationId).then(function (response) {
                    $scope.tracking = response.data;
                    if ($scope.lastSubmittedStage === 'PREAUTH') {
                        updatePreauthResolution(response.data);
                    }
                    if (!response.data ||
                        response.data.completedAt ||
                        response.data.claimState === 'ERROR' ||
                        response.data.requestState === 'ERROR' ||
                        response.data.claimState === 'REJECTED' ||
                        response.data.requestState === 'REJECTED' ||
                        attempts >= maxAttempts) {
                        $interval.cancel(timer);
                    }
                }).catch(function () {
                    if (attempts >= maxAttempts) {
                        $interval.cancel(timer);
                    }
                });
            }, 5000);
        }

        function submitWithProof (process, submitFunction, files) {
            syncContext();
            $scope.actionError = null;
            $scope.actionMessage = null;

            if (!$scope.model.patientUuid) {
                $scope.actionError = 'Patient information is required.';
                return;
            }

            if (!$scope.model.visitUuid) {
                $scope.actionError = 'Please select a visit.';
                return;
            }

            var authId = $scope.biometricProofs[process] || null;
            var exemptionId = $scope.biometricProofs[process + '_EXEMPTION'] || null;
            if (authId && exemptionId) {
                $scope.actionError = 'Use either biometric authentication or biometric exemption, not both.';
                return;
            }

            if (!authId && !exemptionId) {
                $scope.actionError = process === 'PREAUTH'
                    ? 'Complete preauthorization biometric authentication or exemption first.'
                    : 'Complete discharge biometric authentication or exemption first.';
                return;
            }

            $scope.model.biometricAuthId = authId;
            $scope.model.biometricExemptionId = exemptionId;
            var request = angular.copy($scope.model);
            return submit(submitFunction(request, files || [])).then(function (outcome) {
                if (!outcome || !outcome.success) {
                    return outcome;
                }
                $scope.actionMessage = 'PM-JAY request submitted. Check tracking for the final outcome.';
                if (submitFunction === pmjayService.preauthorize && outcome.data && outcome.data.preAuthRef) {
                    $scope.model.preAuthRef = outcome.data.preAuthRef;
                }
                return outcome;
            });
        }

        function showBiometricError (error) {
            $scope.biometricError = (error.data && (error.data.error || error.data.message)) || 'Biometric authentication failed';
        }

        function resetBiometricState (keepProcess) {
            if (!keepProcess) {
                $scope.biometric.process = 'PREAUTH';
            }

            $scope.biometricResult = null;
            $scope.biometricVerified = false;
            $scope.biometricMessage = null;
            $scope.biometricError = null;
            $scope.biometricCaptureMessage = null;

            $scope.biometric.pidData = null;
            $scope.biometric.aadhaarNumber = null;
            $scope.biometric.mobileNumber = null;
            $scope.biometric.captureStatus = 'NOT_STARTED';
            $scope.biometric.isSimulated = false;

            $scope.faceQrUrl = null;
            $scope.faceCaptureResult = null;
        }

        function onAuthModeChanged (process, newMode, oldMode) {
            if (newMode === oldMode) {
                return;
            }

            $scope.biometric.process = process;
            $scope.biometric.authMode = newMode;
            resetBiometricState(true);
        }

        $scope.$watch('biometricModes.PREAUTH', function (newMode, oldMode) {
            onAuthModeChanged('PREAUTH', newMode, oldMode);
        });

        $scope.$watch('biometricModes.DISCHARGE', function (newMode, oldMode) {
            onAuthModeChanged('DISCHARGE', newMode, oldMode);
        });
    }]);
