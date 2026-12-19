import {
	setupDetection,
	updateDetectionSettings,
	getDetectionSettings,
	detectTheImage,
	checkCacheImg,
	handleVideoFrame,
} from "../modules/detection/detection-manager.js";

function getDefaultSettings() {
	const defaultSettings = {
		pordaAppStatus: true,
		isDetectMale: false,
		isDetectFemale: true,
		isDetectAds: false,
		isDetectImage: true,
		isDetectVideo: true,

		isObjectCoverBlur: true,
		isObjectCoverColor: false,
		colorPickerValue: "#B4B4B4",
		isRoundBox: true,
		isBgImgColor: false,
		isFullImgBlur: false,
		accuracyScore: "40",
		accuracyScoreNumber: 40,

		isObjectCoverBlurVideo: true,
		isObjectCoverColorVideo: false,
		isObjectCoverBgVideo: false,
		colorPickerValueVideo: "#B4B4B4",
		isRoundBoxVideo: true,
		accuracyScoreVideo: "55",
		accuracyScoreNumberVideo: 55,

		isInitiallyImgBlur: true,
		isBlockAllImage: false,

		targetClasses: [1],
		whitelist: [],
	};
	return defaultSettings;
}

async function fetchPordaStoredSettings() {
	const result = await browser.storage.sync.get(["pordaSettings"]);
	return result.pordaSettings || getDefaultSettings();
}

async function getCurrentTab() {
	const tabs = await browser.tabs.query({
		active: true,
		currentWindow: true,
	});
	return tabs[0] ?? null;
}

// The detector runs directly in the Firefox background event page, which has
// a DOM (Image, canvas, WebGL, IndexedDB).
const detectionReady = (async () => {
	const settings = await fetchPordaStoredSettings();
	await setupDetection(settings);
})().catch((error) => {
	console.error("PordaAI: detection setup failed", error);
});

// ---------------------------------------------------------------------------
// Image helpers for the content script's CORS fallback ("makeImgUrl")
// ---------------------------------------------------------------------------

const resizeForContentScript = (width, height) => {
	let imgWidth = width;
	let imgHeight = height;
	const maxWidth = 1100;
	const maxHeight = 800;

	if (imgWidth > maxWidth || imgHeight > maxHeight) {
		const aspectRatio = imgWidth / imgHeight;
		if (imgWidth > imgHeight) {
			imgWidth = maxWidth;
			imgHeight = imgWidth / aspectRatio;
		} else {
			imgHeight = maxHeight;
			imgWidth = imgHeight * aspectRatio;
		}
	}

	return { imgWidth, imgHeight };
};

const loadImageForContentScript = async (imgSrc) => {
	const img = new Image();

	return await new Promise((resolve, reject) => {
		img.onload = () => {
			try {
				const { imgWidth, imgHeight } = resizeForContentScript(
					img.width,
					img.height
				);

				const canvas = document.createElement("canvas");
				const ctx = canvas.getContext("2d");
				canvas.width = imgWidth;
				canvas.height = imgHeight;
				ctx.drawImage(img, 0, 0, imgWidth, imgHeight);

				const resizedImg = new Image();
				resizedImg.src = canvas.toDataURL("image/jpeg", 0.6);
				resolve(resizedImg);
				img.src = "";
			} catch (error) {
				reject(error);
			}
		};
		img.onerror = (error) => reject(error);

		try {
			img.src = imgSrc;
		} catch (error) {
			reject(error);
		}
	});
};

const makeImgUrl = async (imageSrc) => {
	try {
		const resizedImg = await loadImageForContentScript(imageSrc);
		return resizedImg.src;
	} catch (error) {
		return "error";
	}
};

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

const broadcastSettings = (settings) => {
	browser.tabs
		.query({})
		.then((tabs) =>
			Promise.all(
				tabs.map((tab) =>
					Number.isInteger(tab.id)
						? browser.tabs
								.sendMessage(tab.id, {
									type: "updateSettings",
									updatedSettings: settings,
								})
								.catch(() => {})
						: undefined
				)
			)
		)
		.catch((error) => {
			console.error("PordaAI: could not broadcast settings:", error);
		});
};

async function handleMessage(message, sender) {
	if (!message || typeof message !== "object") return;

	switch (message.type) {
		case "getStoredSettings": {
			const settings = await fetchPordaStoredSettings();
			return { settings };
		}

		case "getSenderTab": {
			if (!sender.tab) return undefined;
			return { tabId: sender.tab.id, url: sender.tab.url };
		}

		case "getCurrentTab": {
			return await getCurrentTab();
		}

		case "getSettings": {
			await detectionReady;
			return getDetectionSettings();
		}

		case "updateSettings": {
			await detectionReady;
			const settings = { ...(message.updatedSettings || {}) };
			delete settings.whitelist;
			updateDetectionSettings(settings);
			broadcastSettings(settings);
			return { status: "Settings updated" };
		}

		case "detectImg": {
			await detectionReady;
			detectTheImage(message, sender);
			return { status: "Image detection started" };
		}

		case "checkCacheImg": {
			await detectionReady;
			return await checkCacheImg(message.image);
		}

		case "detectVideoFrame": {
			await detectionReady;
			handleVideoFrame(message, sender);
			return { status: "Video frame detection started" };
		}

		case "makeImgUrl": {
			return await makeImgUrl(message.image);
		}

		default:
			return;
	}
}

browser.runtime.onMessage.addListener((message, sender) => {
	return handleMessage(message, sender);
});

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

browser.runtime.onInstalled.addListener(async (details) => {
	if (details.reason === "install") {
		browser.tabs
			.create({ url: "https://forms.gle/yQk4yesWcuv65Ruw7" })
			.catch((error) => {
				console.error("PordaAI: could not open install page:", error);
			});
	}

	try {
		const result = await browser.storage.sync.get(["pordaSettings"]);
		if (!result.pordaSettings) {
			await browser.storage.sync.set({
				pordaSettings: getDefaultSettings(),
			});
		}
	} catch (error) {
		console.error("PordaAI: could not initialise settings:", error);
	}
});

browser.runtime.onUpdateAvailable.addListener((details) => {
	const currentVersion = browser.runtime.getManifest().version;
	const [currentMajor, currentMinor, currentPatch] = currentVersion
		.split(".")
		.map(Number);
	const [updateMajor, updateMinor, updatePatch] = details.version
		.split(".")
		.map(Number);

	if (
		updateMajor > currentMajor ||
		updateMinor > currentMinor ||
		updatePatch - currentPatch >= 2
	) {
		console.log(`Significant update available: Version ${details.version}`);
		browser.tabs.create({ url: "https://forms.gle/LnrFyZD1rDDMegX2A" });
	} else {
		console.log(`Minor update available: Version ${details.version}`);
	}

	// Reload the extension to apply the update
	browser.runtime.reload();
});

browser.runtime
	.setUninstallURL("https://forms.gle/FsTbNJhFDguk513Q9")
	.catch((error) => {
		console.error("PordaAI: error setting uninstall URL:", error);
	});
