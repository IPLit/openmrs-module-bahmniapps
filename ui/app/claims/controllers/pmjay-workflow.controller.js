'use strict';

angular.module('bahmni.claims').controller('PmjayWorkflowController',
    ['$scope', '$stateParams', '$interval', 'pmjayService', function ($scope, $stateParams, $interval, pmjayService) {
        $scope.model = {patientUuid: $stateParams.patientUuid, schemeCode: 'PMJAY', documentMetadata: [], items: []};
        $scope.packages = [];
        $scope.documents = {
            preauth: [],
            enhancement: [],
            finalClaim: []
        };
        $scope.biometricBusy = false;
        $scope.biometricModes = {
            PREAUTH: 'FINGERPRINT',
            DISCHARGE: 'FINGERPRINT'
        };
        $scope.biometric = {authMode: 'FINGERPRINT', process: 'PREAUTH'};
        $scope.biometricProofs = {};
        $scope.busy = false;
        $scope.exemption = {reason: '', patientSigned: false, hospitalRepresentative: '', hospitalSigned: false, file: null};
        $scope.packageError = null;
        $scope.actionError = null;
        $scope.actionMessage = null;
        $scope.biometricConfig = {
            captureMode: 'SIMULATOR',
            deviceAvailable: false
        };
        function syncContext () {
            var patient = $scope.patient || $scope.$parent.patient;
            $scope.model.patientUuid =
                $stateParams.patientUuid || $scope.$parent.patientUuid ||
                (patient && patient.uuid) || $scope.model.patientUuid;

            $scope.model.visitUuid = $scope.$parent.selectedVisitUuid || $scope.model.visitUuid;
            if (patient) {
                $scope.model.abhaId = $scope.getAbhaNumber(patient) || null;
            }

            $scope.model.policyNumber = $scope.getPatientAttribute('Insurance Number') || null;
            $scope.model.payerName = $scope.getPatientAttribute('Insurance Company Name') || null;
            $scope.model.schemeCode = 'PMJAY';
        }
        $scope.$watch('$parent.selectedVisitUuid', function (visitUuid) {
            $scope.model.visitUuid = visitUuid;
        });

        $scope.searchPackages = function () {
            $scope.packageError = null;
            return pmjayService.packages($scope.packageQuery, $scope.specialtyCode)
                .then(function (response) { $scope.packages = response.data || []; })
                .catch(function (error) {
                    $scope.packageError = (error.data && (error.data.message || error.data.error)) || 'Unable to retrieve PM-JAY packages';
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

            return submitWithProof('PREAUTH', pmjayService.coverageEligibility, []);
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
            return submitWithProof('PREAUTH', pmjayService.preauthorize, $scope.documents.preauth);
        };

        $scope.submitEnhancement = function () {
            return submitWithProof('PREAUTH', pmjayService.enhance, $scope.documents.enhancement);
        };

        $scope.submitClaim = function () {
            return submitWithProof('DISCHARGE', pmjayService.submitClaim, $scope.documents.finalClaim);
        };

        $scope.startBiometric = function (process, patient) {
            if ($scope.biometricBusy || $scope.busy) {
                return;
            }

            syncContext();
            var patientUuid = (patient && patient.uuid) || $scope.model.patientUuid;
            var abhaNumber = $scope.getAbhaNumber(patient);
            var payerName = $scope.getPatientAttribute('Insurance Company Name');

            if (!patientUuid) {
                $scope.biometricError = 'Patient information is not available.';
                return;
            }

            if (!abhaNumber) {
                $scope.biometricError = 'Patient ABHA Number is not available.';
                return;
            }

            var request = {
                patientUuid: patientUuid,
                abhaNumber: abhaNumber,
                payerName: payerName || null,
                payerCode: null,
                process: process,
                authMode: $scope.biometric.authMode
            };

            $scope.biometric.process = process;
            $scope.biometricResult = null;
            $scope.faceQrUrl = null;
            $scope.biometricError = null;

            return pmjayService.biometricInit(request).then(function (response) {
                $scope.biometricResult = response.data;
                if (response.data.qrUrl) {
                    $scope.faceQrUrl = response.data.qrUrl;
                }
            }).catch(showBiometricError);
        };

        $scope.captureBiometric = function (type) {
            $scope.biometricError = null;
            $scope.biometricCaptureMessage = null;
            $scope.biometric.authMode = type;
            $scope.biometric.pidData = null;
            $scope.biometric.captureStatus = 'NOT_STARTED';
            $scope.biometric.isSimulated = false;

            if ($scope.biometricConfig.captureMode === 'SIMULATOR') {
                $scope.biometric.captureStatus = 'CAPTURED_SIMULATED';
                $scope.biometric.isSimulated = true;
                $scope.biometricCaptureMessage = type + ' capture simulated successfully.';
                return;
            }

            $scope.biometricError = 'RD Service integration is not configured.';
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
            // Prevent duplicate requests
            if ($scope.biometricBusy) {
                return;
            }

            if (!$scope.biometricResult || !$scope.biometricResult.transactionId) {
                $scope.biometricError = 'Start biometric authentication first.';
                return;
            }

            if ($scope.biometric.authMode !== 'FACE_AUTH' && !$scope.biometric.pidData) {
                $scope.biometricError = 'Biometric PID data is required.';
                return;
            }

            $scope.biometricBusy = true;
            $scope.biometricError = null;
            $scope.biometricMessage = null;

            var payload = {
                transactionId: $scope.biometricResult.transactionId,
                patientUuid: $scope.model.patientUuid,
                process: $scope.biometric.process,
                authMode: $scope.biometric.authMode,
                pidData: $scope.biometric.pidData
            };

            return pmjayService.verifyBiometric(payload).then(function (response) {
                var result = response.data;
                if (!result || !result.id) {
                    throw new Error('Biometric verification did not return an authentication ID.');
                }

                var process = $scope.biometric.process;
                $scope.biometricProofs[process] = result.id;
                // Remove an older exemption if genuine authentication succeeds.
                delete $scope.biometricProofs[process + '_EXEMPTION'];
                $scope.model.biometricAuthId = result.id;
                $scope.model.biometricExemptionId = null;
                $scope.biometricMessage = 'Biometric authentication successful.';
                $scope.biometricVerified = true;
                return response;
            }).catch(function (error) {
                $scope.biometricVerified = false;
                $scope.biometricError = error.data && error.data.message
                    ? error.data.message
                    : error.message ||
                    'Biometric verification failed.';
                throw error;
            }).finally(function () {
                $scope.biometricBusy = false;
            });
        };

        $scope.uploadExemption = function () {
            syncContext();

            if (!$scope.model.patientUuid) {
                $scope.biometricError = 'Patient information is required.';
                return;
            }

            if (!$scope.exemption.reason || !$scope.exemption.reason.trim()) {
                $scope.biometricError = 'Please enter the exemption reason.';
                return;
            }

            if (!$scope.exemption.hospitalRepresentative || !$scope.exemption.hospitalRepresentative.trim()) {
                $scope.biometricError = 'Please enter the hospital representative.';
                return;
            }

            if (!$scope.exemption.file) {
                $scope.biometricError = 'Please attach the exemption supporting document.';
                return;
            }

            var data = {
                patientUuid: $scope.model.patientUuid,
                visitUuid: $scope.model.visitUuid,
                process: $scope.biometric.process,
                reason: $scope.exemption.reason,
                patientSigned: $scope.exemption.patientSigned,
                hospitalRepresentative: $scope.exemption.hospitalRepresentative,
                hospitalSigned: $scope.exemption.hospitalSigned
            };

            $scope.biometricBusy = true;
            return pmjayService.uploadBiometricExemption(data, $scope.exemption.file).then(function (response) {
                var id = response.data.id;
                var process = $scope.biometric.process;
                $scope.biometricProofs[process + '_EXEMPTION'] = id;
                delete $scope.biometricProofs[process];
                $scope.model.biometricExemptionId = id;
                $scope.model.biometricAuthId = null;
                $scope.actionMessage = 'Biometric exemption submitted successfully.';
            }).catch(showBiometricError)
            .finally(function () {
                $scope.biometricBusy = false;
            });
        };

        $scope.setExemptionFile = function (element) {
            $scope.$apply(function () { $scope.exemption = $scope.exemption || {}; $scope.exemption.file = element.files[0]; });
        };

        $scope.addFiles = function (element, stage) {
            var files = Array.prototype.slice.call(element.files || []);

            $scope.$apply(function () {
                $scope.documents[stage] = files;
            });
        };

        function submit (promise) {
            $scope.busy = true;
            $scope.error = null;
            $scope.actionError = null;
            return promise.then(function (response) {
                $scope.result = response.data;
                if (response.data && response.data.correlationId) poll(response.data.correlationId);
                return {success: true, data: response.data};
            }).catch(function (error) {
                $scope.error = (error.data && (error.data.error || error.data.message)) || 'PM-JAY request failed';
                $scope.actionError = $scope.error;
                return {success: false, error: error};
            }).finally(function () { $scope.busy = false; });
        }

        function submitWithProof (process, submitFunction, files) {
            syncContext();

            $scope.actionError = null;
            $scope.actionMessage = null;

            var authId = $scope.biometricProofs[process] || null;
            var exemptionId =
                $scope.biometricProofs[process + '_EXEMPTION'] || null;

            if (!authId && !exemptionId) {
                $scope.actionError = process === 'PREAUTH'
                    ? 'Complete preauthorization biometric authentication or exemption first.'
                    : 'Complete discharge biometric authentication or exemption first.';
                return;
            }

            $scope.model.biometricAuthId = authId;
            $scope.model.biometricExemptionId = exemptionId;

            return submit(submitFunction($scope.model, files || [])).then(function (outcome) {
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

        function poll (correlationId) {
            var attempts = 0;
            var timer = $interval(function () {
                attempts++;
                pmjayService.tracking(correlationId).then(function (response) {
                    $scope.tracking = response.data;
                    if (response.data.completedAt || response.data.claimState === 'ERROR' || attempts >= 30) $interval.cancel(timer);
                });
            }, 5000);
        }
    }]);
