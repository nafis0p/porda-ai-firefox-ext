import {
    createCanvasForVideo,
    renderBoxesForVideo,
    renderBlurBoxesForVideo,
    renderBoxesBgColorForVideo,
} from "./renderBoxVideo.js";

const minimum_delay_to_put_result = 30;
let last_capturing_time = performance.now();
const DEFAULT_DELAY_MS = 600;
const LONG_DELAY_MS = 2000;
let isProcessingFrame = false;
let delayFrameMs = DEFAULT_DELAY_MS;
let lastObjectFound = 0;
let videoFrameDrawingCanva;
let videoFrameDrawingCtx;
let pordaSettings = [];
let video_canva;
let videoNodeProcessing = [];
let currentVideo;
let idleCallbackId;
let idleCallbackIdList = [];
let animationFrameIdList = [];

export const updateSettingsVideoProcessing = (settings) => {
    pordaSettings = settings;
};

const generateUUID = () => {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
        return crypto.randomUUID();
    }
    const bytes = new Uint8Array(16);
    if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
        crypto.getRandomValues(bytes);
    } else {
        for (let i = 0; i < bytes.length; i++) {
            bytes[i] = Math.floor(Math.random() * 256);
        }
    }
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

const createVideoFrameCanvas = (width, height) => {
    if (typeof OffscreenCanvas === "function") {
        try {
            const c = new OffscreenCanvas(width, height);
            if (c.getContext("2d", { alpha: false, willReadFrequently: true })) {
                return c;
            }
        } catch (_) {}
    }
    const c = document.createElement("canvas");
    c.width = width;
    c.height = height;
    return c;
};

const scheduleIdle = (callback) =>
    typeof requestIdleCallback === "function"
        ? requestIdleCallback(callback)
        : setTimeout(callback, 100);

const cancelScheduledIdle = (id) =>
    typeof cancelIdleCallback === "function"
        ? cancelIdleCallback(id)
        : clearTimeout(id);

// Android Firefox < 164 silently draws nothing for hardware-decoded video
// frames (https://bugzil.la/1526207). Detect an empty/black capture so we
// don't spend model inference on blank frames.
const isBlankFrame = (ctx, width, height) => {
    if (width < 2 || height < 2) return true;
    const points = [
        [Math.floor(width / 2), Math.floor(height / 2)],
        [Math.floor(width / 4), Math.floor(height / 4)],
        [Math.floor((3 * width) / 4), Math.floor(height / 4)],
        [Math.floor(width / 4), Math.floor((3 * height) / 4)],
        [Math.floor((3 * width) / 4), Math.floor((3 * height) / 4)],
    ];
    for (const [x, y] of points) {
        const data = ctx.getImageData(x, y, 1, 1).data;
        if (data[0] > 3 || data[1] > 3 || data[2] > 3) return false;
    }
    return true;
};

// Delay execution for a given time
function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function calculateVideoDimensions(source) {
    if (!source.videoWidth) {
        return [source.clientWidth, source.clientHeight];
    }

    const videoWidth = source.videoWidth;
    const videoHeight = source.videoHeight;
    const clientWidth = source.clientWidth;
    const clientHeight = source.clientHeight;

    const aspectRatio = videoWidth / videoHeight;

    // Calculate scaled width and height
    let scaledWidth, scaledHeight;

    // Fit by width first
    scaledHeight = clientWidth / aspectRatio;
    if (scaledHeight <= clientHeight) {
        scaledWidth = clientWidth;
    } else {
        // If height doesn't fit, fit by height instead
        scaledHeight = clientHeight;
        scaledWidth = clientHeight * aspectRatio;
    }

    return [Math.round(scaledWidth), Math.round(scaledHeight)];
}


function handleNewPlay(video) {}

function handlePlay(event) {
    const video = event.target;

    // if (video?.frameRequestId !== undefined) {
    //     console.log("Event listener Play", video.frameRequestId);
    // } else {
    //     console.log("Event listener Play - frameRequestId is undefined");
    // }

    // if (currentVideo && currentVideo !== video) {
    // 	cancelIdleCallback(video.idleCbId);
    // 	cancelAnimationFrame(video.frameRequestId);
    // 	// for (let i = idleCallbackIdList.length - 1; i >= 0; i--) {
    // 	// 	if (idleCallbackIdList[i] !== video.idleCbId) {
    // 	// 		cancelIdleCallback(idleCallbackIdList[i]);
    // 	// 		idleCallbackIdList.splice(i, 1); // Remove the element
    // 	// 	}
    // 	// }
    // 	// for (let i = animationFrameIdList.length - 1; i >= 0; i--) {
    // 	// 	if (animationFrameIdList[i] !== video.frameRequestId) {
    // 	// 		cancelAnimationFrame(animationFrameIdList[i]);
    // 	// 		animationFrameIdList.splice(i, 1); // Remove the element
    // 	// 	}
    // 	// }

    // }
    //currentVideo = video;
    //video.frameRequestId = requestAnimationFrame(() => captureVideoFrame(video));

    startsCaptutingVideo(video);
    lastObjectFound = performance.now();
}

const cancelVideoDetection = (video) => {
    // video.started = null;
    if (video?.frameRequestId) {
        cancelAnimationFrame(video.frameRequestId);
        video.frameRequestId = null;
        // console.log("animation frame id removed", video.frameRequestId)
    }
    if (video?.idleCbId) {
        cancelScheduledIdle(video.idleCbId);
        video.idleCbId = null;
        // console.log("Call back video id removed", video.idleCbId)
    }
};
function handlePauseEnd(event) {
    const video = event.target;
    // console.log("Event listner pause or end", video.frameRequestId, video.idleCbId);
    cancelVideoDetection(video);
    // cancelIdleCallback(node.idleCbId);
    // console.log("animation frame id removed",idleCallbackId)
}

function addVideoListeners(video) {
    //video.addEventListener('canplay', loadVideoElement);
    video.addEventListener("play", handlePlay);
    video.addEventListener("pause", handlePauseEnd);
    video.addEventListener("ended", handlePauseEnd);
    //video.frameRequestId = null;
}

const loadVideoElement = async (video) => {
    if (video?.isLoaded) return true; //is video already loaded

    if (!video || !(video instanceof HTMLVideoElement)) {
        throw new Error("Invalid video element");
    }

    return new Promise((resolve, reject) => {
        // Do NOT force crossorigin="anonymous": on cross-origin videos without
        // CORS headers that makes the video itself fail to load, and a tainted
        // canvas still cannot be read back. Let the video play normally.
        if (video.readyState >= 3 && video.videoHeight > 2) {
            video.isLoaded = true;
            addVideoListeners(video);
            resolve(true);
            return;
        }
        video.onloadeddata = () => {
            if (video.videoHeight) {
                video.isLoaded = true;
                addVideoListeners(video);
                resolve(true);
            } else {
                reject(new Error("Video loaded but has no valid height"));
            }
        };

        video.onerror = () => reject(new Error("Failed to load video"));
    });
};

let enterCaptuting = false;
const startsCaptutingVideo = async (node) => {
    // if (node.started){
    //     console.log("already started capturing");
    //     return;
    // }
    // node.started = true;

    // if (node.paused || node.ended) {

    // }
    // if (enterCaptuting)
    // {
    //     node.onplay = () => {
    //         startsCaptutingVideo(node);
    //     };
    //     return;

    // }

    
    try {
        let newWidth = 0;
        let newHeight = 0;
        const result = calculateVideoDimensions(node);

        const finelWidth = result[0];
        const finelHeight = result[1];

        if (finelWidth > 320 || finelHeight > 320) {
            const maxSize = Math.max(finelWidth, finelHeight);

            if (maxSize === finelWidth) {
                // Width is max
                newWidth = 320;
                const downscaleFactor = maxSize / 320;
                newHeight = parseInt(finelHeight / downscaleFactor);
            } else {
                // Height is max
                newHeight = 320;
                const downscaleFactor = maxSize / 320;
                newWidth = parseInt(finelWidth / downscaleFactor);
            }
        } else {
            newWidth = finelWidth;
            newHeight = finelHeight;
        }

        if (!videoFrameDrawingCanva) {
            videoFrameDrawingCanva = createVideoFrameCanvas(newWidth, newHeight);
            videoFrameDrawingCtx = videoFrameDrawingCanva.getContext("2d", {
                alpha: false,
                willReadFrequently: true,
            });
        }

        if (
            videoFrameDrawingCanva.width !== newWidth ||
            videoFrameDrawingCanva.height !== newHeight
        ) {
            videoFrameDrawingCanva.width = newWidth;
            videoFrameDrawingCanva.height = newHeight;
        }

        //if two video was paied.
        // if (currentVideo.src && currentVideo.src !== node.src) {
        // 	cancelVideoDetection(currentVideo)

        //     currentVideo = node;
        // }

        if (node.idleCbId) {
            //cancelVideoDetection(node);
            detectionCycle(node, newWidth, newHeight);
        } else {
            idleCallbackId = scheduleIdle(() => {
                detectionCycle(node, newWidth, newHeight);
            });
            node.idleCbId = idleCallbackId;
        }

        // idleCallbackIdList.push(idleCallbackId);
    } catch (e) {
        //console.log("processVideo error", e);
    }
};
export const readyVideoElementForProcessing = async (node, isfb) => {
    try {
        node.dataset.PordaCondition = "Loading";
        if (!node.isLoaded) {
            await loadVideoElement(node);
        }
        node.dataset.PordaCondition = "processing";

        if (!isfb) {
            startsCaptutingVideo(node);
        }

        // node.onplay = () => {
        //     startsCaptutingVideo(node);
        // };
    } catch (er) {}
};

// Task-id based video frame detection (same idea as images):
// each frame gets a taskId, the background page answers later with a
// separate "videoFrameDetectionResult" message carrying that taskId.
const VIDEO_TASK_TIMEOUT_MS = 5000;
const pendingVideoTasks = new Map(); // taskId -> { video, timeoutId }

// Remove a pending task and release the frame slot
const finishVideoTask = (taskId) => {
    const task = pendingVideoTasks.get(taskId);
    if (!task) return null;
    clearTimeout(task.timeoutId);
    pendingVideoTasks.delete(taskId);
    isProcessingFrame = false;
    return task;
};

const sendFrameBackground = (frameBlob, video) => {
    const taskId = generateUUID();
    video.dataset.PordaVideoTaskId = taskId; // last frame task sent for this video

    // Safety net: if no result ever comes back (background restarted, message lost),
    // release the slot so detection keeps running.
    const timeoutId = setTimeout(
        () => finishVideoTask(taskId),
        VIDEO_TASK_TIMEOUT_MS
    );
    pendingVideoTasks.set(taskId, { video, timeoutId });

    // Send the Blob directly (Firefox supports structured-cloned Blobs in runtime messaging;
    // host-page blob: URLs cannot be fetched cross-origin from the background page).
    browser.runtime
        .sendMessage({
            type: "detectVideoFrame",
            frame: frameBlob,
            taskid: taskId,
        })
        .catch(() => {
            // Only an acknowledgement; the result arrives via onMessage.
            finishVideoTask(taskId);
        });
};

browser.runtime.onMessage.addListener((message) => {
    if (message?.type !== "videoFrameDetectionResult") return;

    // browser.tabs.sendMessage may reach every frame of the tab;
    // only the frame that owns this taskId handles it.
    const task = finishVideoTask(message.taskId);
    if (task) {
        putCoverOnVideoAsResult(message.result, task.video);
    }
    return Promise.resolve({ received: true });
});

const detectionCycle = async (video, width, height) => {
    // console.log("in detection cycle");
    const currentTime = performance.now();
    const timediff = currentTime - last_capturing_time;

    const shouldDetectVideo =
        pordaSettings.pordaAppStatus &&
        pordaSettings.isDetectVideo &&
        (pordaSettings.isDetectMale || pordaSettings.isDetectFemale);

    if (!shouldDetectVideo) {
        delayFrameMs = 2000;
        video_canva?.clearRect(0, 0, video.clientWidth, video.clientHeight); // clean canvas
        isProcessingFrame = false;
        browser.runtime
            .sendMessage({ type: "getSettings" })
            .then((response) => {
                if (response) pordaSettings = response;
            })
            .catch((error) => {
                console.error("Error getting settings from background:", error);
            });
    } else {
        delayFrameMs = DEFAULT_DELAY_MS;
    }

    //if (!video.onplay) return;

    if (videoFrameDrawingCanva.width < 2 || videoFrameDrawingCanva.height < 2) {
    } else {
        if (
            (!video.paused || !video.ended) &&
            shouldDetectVideo &&
            timediff > minimum_delay_to_put_result
        ) {
            last_capturing_time = currentTime;
            if (!isProcessingFrame) {
                try {
                    isProcessingFrame = true;
                    videoFrameDrawingCtx.drawImage(video, 0, 0, width, height);
                    if (isBlankFrame(videoFrameDrawingCtx, width, height)) {
                        // Android's broken video readback produces an empty
                        // canvas; skip this frame instead of inferring nothing.
                        isProcessingFrame = false;
                    } else {
                        const blob = await canvastoBlob(videoFrameDrawingCanva);

                        // isProcessingFrame is released when the result
                        // (or timeout / send error) for this task comes back.
                        sendFrameBackground(blob, video);
                    }
                } catch (er) {
                    isProcessingFrame = false;
                      console.error("Canvas is tainted, cannot create blob", er);
                    //cancelVideoDetection(video);
                }
            }
        }
    }

    const diff = currentTime - lastObjectFound;
    // if ( diff > 30000) {
    //     await delay(1000)
    // }
    // else if ( diff > 20000) {
    //     await delay(700)
    // }
    // else if ( diff > 15000) {
    //     await delay(500)
    // }
    // else if ( diff > 10000) {
    //     await delay(300)
    // }
    //console.log(diff);
    if (diff > 5000) {
        //will do later further
        await delay(delayFrameMs);
        //console.log("delied");
    }

    if (video.paused || video.ended) {
        // video.onplay = () => {
        //     video.frameRequestId = requestAnimationFrame(() =>
        //         detectionCycle(video, width, height)
        //     );
        //     // startsCaptutingVideo(video);
        // };
    } else {
        video.frameRequestId = requestAnimationFrame(() =>
            detectionCycle(video, width, height)
        );
    }
};

// Render detection result on video
const putCoverOnVideoAsResult = (response, video) => {
    if (response === "processingFrame" || response === "frameError") {
        if (video_canva) {
            video_canva.clearRect(0, 0, video.clientWidth, video.clientHeight); // clean canvas
        }
        return;
    }

    if (!Array.isArray(response) || response.length < 2) {
        return;
    }

    const result = response[0];
    pordaSettings = response[1];

    if (!pordaSettings?.pordaAppStatus || !Array.isArray(result) || result.length < 3) {
        if (video_canva) {
            video_canva.clearRect(0, 0, video.clientWidth, video.clientHeight); // clean canvas
        }
        return;
    }

    let boxes_data = Object.values(result[0]);
    let scores_data = Object.values(result[1]);
    let classes_data = Object.values(result[2]);

    let filtered_boxes = [];
    let hasObject = false;

    for (let i = 0; i < scores_data.length; ++i) {
        let score = scores_data[i] * 100;
        if (
            (pordaSettings.targetClasses || []).includes(classes_data[i]) &&
            score > pordaSettings.accuracyScoreNumberVideo
        ) {
            hasObject = true;
            lastObjectFound = performance.now();
            let [y1, x1, y2, x2] = boxes_data.slice(i * 4, (i + 1) * 4);
            filtered_boxes.push(y1);
            filtered_boxes.push(x1);
            filtered_boxes.push(y2);
            filtered_boxes.push(x2);
        }
    }

    if (!hasObject || !pordaSettings.isDetectVideo) {
        if (video_canva) {
            video_canva.clearRect(0, 0, video.clientWidth, video.clientHeight); // clean canvas
        }
        return;
    }

    video_canva = createCanvasForVideo(video);
    video_canva.clearRect(0, 0, video.clientWidth, video.clientHeight); // clean canvas

    //console.log("Video detections result", result)

    if (pordaSettings.isObjectCoverBlurVideo) {
        renderBlurBoxesForVideo(
            video_canva,
            video,
            filtered_boxes,
            video_canva.canvas.width,
            video_canva.canvas.height
        );
    } else if (pordaSettings.isObjectCoverBgVideo) {
        renderBoxesBgColorForVideo(
            video_canva,
            video,
            filtered_boxes,
            pordaSettings.isRoundBoxVideo
        );
    } else if (pordaSettings.isObjectCoverColorVideo) {
        renderBoxesForVideo(
            video_canva,
            filtered_boxes,
            pordaSettings.isRoundBoxVideo,
            pordaSettings.colorPickerValueVideo
        );
    }
};
// Convert canvas to blob
const canvastoBlob = (videoFrameCanva) => {
    const type = "image/jpeg";
    const quality = 0.7;

    if (videoFrameCanva.convertToBlob) {
        return videoFrameCanva.convertToBlob({ type, quality });
    }

    return new Promise((resolve, reject) => {
        videoFrameCanva.toBlob(
            (blob) =>
                blob
                    ? resolve(blob)
                    : reject(new Error("Failed to convert canvas to Blob")),
            type,
            quality
        );
    });
};

