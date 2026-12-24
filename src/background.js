import {
	setupDetection,
	updateDetectionSettings,
	getDetectionSettings,
	detectTheImage,
	checkCacheImg,
	handleVideoFrame,
	flushDetectionCache,
} from "../modules/detection/detection-manager.js";

// Firefox for Android < 164 cannot draw <video> frames into a canvas
// (https://bugzil.la/1526207). Disable video detection there instead of
// spending CPU/GPU on blank frames.
const MIN_ANDROID_VIDEO_FIREFOX = 164;

let platformInfoPromise = null;

const getRuntimePlatform = () => {
	if (!platformInfoPromise) {
		platformInfoPromise = (async () => {
			let os = "unknown";
			let firefoxMajor = null;
			try {
				const info = await browser.runtime.getPlatformInfo();
				os = info.os || os;
			} catch (_) {}
			try {
				if (typeof browser.runtime.getBrowserInfo === "function") {
					const info = await browser.runtime.getBrowserInfo();
					firefoxMajor = parseInt(String(info.version).split(".")[0], 10);
				}
			} catch (_) {}
			if (!Number.isFinite(firefoxMajor)) {
				const match = navigator.userAgent.match(/Firefox\/(\d+)/);
				firefoxMajor = match ? parseInt(match[1], 10) : null;
			}
			return { os, firefoxMajor };
		})();
	}
	return platformInfoPromise;
};

const isAndroidVideoBroken = async () => {
	const { os, firefoxMajor } = await getRuntimePlatform();
	return (
		os === "android" &&
		firefoxMajor !== null &&
		firefoxMajor < MIN_ANDROID_VIDEO_FIREFOX
	);
};

const applyPlatformSettings = async (settings) => {
	if (!(await isAndroidVideoBroken())) return settings;
	return { ...settings, isDetectVideo: false };
};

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
	return applyPlatformSettings(result.pordaSettings || getDefaultSettings());
}

async function getCurrentTab() {
	try {
		let tabs = await browser.tabs.query({
			active: true,
			currentWindow: true,
		});
		if (!tabs.length) {
			tabs = await browser.tabs.query({
				active: true,
				lastFocusedWindow: true,
			});
		}
		if (!tabs.length) {
			// Firefox for Android can return [] when filtering by window from a background context.
			tabs = await browser.tabs.query({ active: true });
		}
		return tabs[0] ?? null;
	} catch (error) {
		console.error("PordaAI: could not query current tab:", error);
		return null;
	}
}

// The detector runs directly in the Firefox background event page, which has
// a DOM (Image, canvas, WebGL, IndexedDB). Setting up detection is cheap;
// the 9 MB model is loaded lazily on the first detection so event-page
// wake-ups (e.g. getStoredSettings) don't pay the startup cost.
const detectionReady = (async () => {
	const settings = await fetchPordaStoredSettings();
	setupDetection(settings);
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

const drawToDataUrl = (source, width, height) => {
	const { imgWidth, imgHeight } = resizeForContentScript(width, height);
	const canvas = document.createElement("canvas");
	const ctx = canvas.getContext("2d");
	canvas.width = Math.max(1, Math.round(imgWidth));
	canvas.height = Math.max(1, Math.round(imgHeight));
	ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
	return canvas.toDataURL("image/jpeg", 0.6);
};

const loadImageForContentScript = async (imgSrc) => {
	if (typeof fetch === "function" && typeof createImageBitmap === "function") {
		try {
			const response = await fetch(imgSrc);
			if (response.ok) {
				const blob = await response.blob();
				const bitmap = await createImageBitmap(blob);
				try {
					return drawToDataUrl(bitmap, bitmap.width, bitmap.height);
				} finally {
					bitmap.close?.();
				}
			}
		} catch (_) {
			// Fall back to HTMLImageElement loading below.
		}
	}

	const img = new Image();
	return await new Promise((resolve, reject) => {
		img.onload = () => {
			try {
				const dataUrl = drawToDataUrl(img, img.width, img.height);
				img.src = "";
				resolve(dataUrl);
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
		return await loadImageForContentScript(imageSrc);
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
			const stored = await browser.storage.sync.get(["pordaSettings"]);
			const settings = stored.pordaSettings || getDefaultSettings();
			return {
				settings,
				videoSupported: !(await isAndroidVideoBroken()),
			};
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
			const effective = await applyPlatformSettings(settings);
			updateDetectionSettings(effective);
			broadcastSettings(effective);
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
		browser.tabs
			.create({ url: "https://forms.gle/LnrFyZD1rDDMegX2A" })
			.catch(() => {});
	} else {
		console.log(`Minor update available: Version ${details.version}`);
	}

	// Reload the extension to apply the update
	browser.runtime.reload();
});

// Best-effort cache flush before the event page unloads (Android may kill the
// process outright, so cache writes are also debounced to 500 ms).
if (browser.runtime.onSuspend) {
	browser.runtime.onSuspend.addListener(() => {
		flushDetectionCache();
	});
}

if (typeof browser.runtime.setUninstallURL === "function") {
	browser.runtime
		.setUninstallURL("https://forms.gle/FsTbNJhFDguk513Q9")
		.catch((error) => {
			console.error("PordaAI: error setting uninstall URL:", error);
		});
}
