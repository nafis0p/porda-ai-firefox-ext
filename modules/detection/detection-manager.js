import ImgCacheBuffer from "./img-cache-buffer.js";
import PordaDetector from "./porda_detector.js";

let pordaSettings;
let imgBuffer;
let porda;
let isProcessingFrame = false;

export const setupDetection = (settings) => {
	pordaSettings = settings;
	imgBuffer = new ImgCacheBuffer(settings);
	porda = new PordaDetector(settings);
	// Model loading is lazy: PordaDetector.detect() calls initModel() on demand.
};

export const flushDetectionCache = () => imgBuffer?.saveCache();

export const updateDetectionSettings = (settings) => {
	pordaSettings = settings;
	porda?.updateSettings(settings);
	imgBuffer?.updateSettings(settings);
};

export const getDetectionSettings = () => pordaSettings;

export const detectTheImage = (request, sender) => {
	if (!imgBuffer) {
		return;
	}
	imgBuffer.enqueue(request.image, sender);
};

export const checkCacheImg = (image) =>
	new Promise((resolve) => {
		if (!imgBuffer) {
			resolve(null);
			return;
		}
		imgBuffer.checkOnlyCache(image, resolve);
	});

// Send a video frame result back to the tab/frame that asked, tagged with its taskId
const sendVideoResultToTab = (request, sender, result) => {
	const tabId = sender.tab?.id;
	if (!Number.isInteger(tabId)) return;
	const options = Number.isInteger(sender.frameId)
		? { frameId: sender.frameId }
		: {};
	browser.tabs
		.sendMessage(
			tabId,
			{
				type: "videoFrameDetectionResult",
				taskId: request.taskid,
				result,
			},
			options
		)
		.catch((error) => {
			console.error("PordaAI: could not send video result to tab:", error);
		});
};

const decodeVideoFrame = async (framePayload) => {
	if (framePayload instanceof Blob) {
		if (typeof createImageBitmap === "function") {
			const bitmap = await createImageBitmap(framePayload);
			return { source: bitmap, cleanup: () => bitmap.close?.() };
		}
		const objectUrl = URL.createObjectURL(framePayload);
		const img = new Image();
		img.src = objectUrl;
		await img.decode();
		return {
			source: img,
			cleanup: () => {
				img.src = "";
				URL.revokeObjectURL(objectUrl);
			},
		};
	}

	if (framePayload instanceof ArrayBuffer || ArrayBuffer.isView(framePayload)) {
		const blob = new Blob([framePayload], { type: "image/jpeg" });
		return decodeVideoFrame(blob);
	}

	if (typeof framePayload === "string" && framePayload.length > 0) {
		const img = new Image();
		img.src = framePayload;
		await img.decode();
		return {
			source: img,
			cleanup: () => {
				img.src = "";
			},
		};
	}

	throw new Error("Unsupported video frame payload");
};

export const handleVideoFrame = async (request, sender) => {
	const framePayload = request.frame;

	if (isProcessingFrame) {
		sendVideoResultToTab(request, sender, "processingFrame");
		return;
	}
	isProcessingFrame = true;

	let decoded = null;
	try {
		decoded = await decodeVideoFrame(framePayload);
		const result = await detectOnVideoFrame(decoded.source);
		sendVideoResultToTab(request, sender, result);
	} catch (error) {
		console.error("PordaAI: video frame detection failed:", error);
		sendVideoResultToTab(request, sender, "frameError");
	} finally {
		decoded?.cleanup?.();
		isProcessingFrame = false;
	}
};

const detectOnVideoFrame = async (frame) => {
	let porda_result;

	if (!pordaSettings?.isDetectVideo || !pordaSettings?.pordaAppStatus) {
		porda_result = "VideoDetectionOff";
	} else {
		porda_result = await porda.detect(frame, false);
	}
	return [porda_result, pordaSettings];
};

export const detectOnImg = async (img, explicitRatio = null) => {
	let porda_result;
	const shouldDetectImg =
		pordaSettings?.pordaAppStatus &&
		pordaSettings?.isDetectImage &&
		(pordaSettings?.isDetectMale || pordaSettings?.isDetectFemale);
	if (!shouldDetectImg) {
		porda_result = "ImageDetectionOff";
	} else {
		porda_result = await porda.detect(img, true, undefined, explicitRatio);
	}
	return porda_result;
};
