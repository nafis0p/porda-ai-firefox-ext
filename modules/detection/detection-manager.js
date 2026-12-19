import ImgCacheBuffer from "./img-cache-buffer.js";
import PordaDetector from "./porda_detector.js";

let pordaSettings;
let imgBuffer;
let porda;
let isProcessingFrame = false;
const videoFrameImage = new Image();

export const setupDetection = async (settings) => {
	pordaSettings = settings;
	porda = new PordaDetector(settings);
	await porda.initModel();
	imgBuffer = new ImgCacheBuffer(settings);
};

export const updateDetectionSettings = (settings) => {
	pordaSettings = settings;
	porda?.updateSettings(settings);
	imgBuffer?.updateSettings(settings);
};

export const getDetectionSettings = () => pordaSettings;

export const detectTheImage = (request, sender) => {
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

export const handleVideoFrame = (request, sender) => {
	const framedataurl = request.frame;

	if (isProcessingFrame) {
		sendVideoResultToTab(request, sender, "processingFrame");
		return;
	}
	isProcessingFrame = true;

	videoFrameImage.onload = () => {
		videoFrameImage.onload = null;
		videoFrameImage.onerror = null;
		detectOnVideoFrame(videoFrameImage)
			.then((result) => {
				isProcessingFrame = false;
				sendVideoResultToTab(request, sender, result);
			})
			.catch(() => {
				isProcessingFrame = false;
				sendVideoResultToTab(request, sender, "frameError");
			})
			.finally(() => {
				videoFrameImage.src = "";
			});
	};
	videoFrameImage.onerror = () => {
		videoFrameImage.onload = null;
		videoFrameImage.onerror = null;
		isProcessingFrame = false;
		sendVideoResultToTab(request, sender, "frameError");
	};
	videoFrameImage.src = framedataurl;
};

const detectOnVideoFrame = async (frame) => {
	let porda_result;

	if (!pordaSettings.isDetectVideo || !pordaSettings.pordaAppStatus) {
		porda_result = "VideoDetectionOff";
	} else {
		porda_result = await porda.detect(frame, false);
	}
	return [porda_result, pordaSettings];
};

export const detectOnImg = async (img) => {
	let porda_result;
	const shouldDetectImg =
		pordaSettings.pordaAppStatus &&
		pordaSettings.isDetectImage &&
		(pordaSettings.isDetectMale || pordaSettings.isDetectFemale);
	if (!shouldDetectImg) {
		porda_result = "ImageDetectionOff";
	} else {
		porda_result = await porda.detect(img, true);
	}
	return porda_result;
};
