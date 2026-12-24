document.addEventListener('DOMContentLoaded', () => {
    loadCheckboxStates();

    // Attach event listeners to save settings automatically when they change
    document.getElementById('porda-status').addEventListener('change', saveCheckboxStates);
    document.getElementById('whitelist').addEventListener('change', saveCheckboxStates);
    document.getElementById('male').addEventListener('change', saveCheckboxStates);
    document.getElementById('female').addEventListener('change', saveCheckboxStates);
    // document.getElementById('ads').addEventListener('change', saveCheckboxStates); // Hidden: Ads blocker removed
    document.getElementById('image').addEventListener('change', saveCheckboxStates);
    document.getElementById('video').addEventListener('change', saveCheckboxStates);
    document.getElementById('object-cover-blur').addEventListener('change', saveCheckboxStates);
    document.getElementById('object-cover-color').addEventListener('change', saveCheckboxStates);
    //document.getElementById('full-img-blur').addEventListener('change', saveCheckboxStates);
    document.getElementById('full-img-color').addEventListener('change', saveCheckboxStates);
    document.getElementById('roundbox').addEventListener('change', saveCheckboxStates);
    document.getElementById('color-picker').addEventListener('input', saveCheckboxStates);
    document.getElementById('accuracy-slider').addEventListener('input', saveCheckboxStates);

    document.getElementById('object-cover-blur-video').addEventListener('change', saveCheckboxStates);
    document.getElementById('object-cover-color-video').addEventListener('change', saveCheckboxStates);
    document.getElementById('img-bg-color-video').addEventListener('change', saveCheckboxStates);
    document.getElementById('roundbox-video').addEventListener('change', saveCheckboxStates);
    document.getElementById('color-picker-video').addEventListener('input', saveCheckboxStates);
    document.getElementById('accuracy-slider-video').addEventListener('input', saveCheckboxStates);

    document.getElementById('initially-img-blur').addEventListener('input', saveCheckboxStates);
    document.getElementById('block-all-image').addEventListener('input', saveCheckboxStates);

    // Update slider value display
    const accuracySlider = document.getElementById('accuracy-slider');
    const accuracyValue = document.getElementById('accuracy-value');
    accuracySlider.addEventListener('input', () => {
        accuracyValue.textContent = accuracySlider.value;
    });
    // Update slider value display
    const accuracySliderVideo = document.getElementById('accuracy-slider-video');
    const accuracyValueVideo = document.getElementById('accuracy-value-video');
    accuracySliderVideo.addEventListener('input', () => {
        accuracyValueVideo.textContent = accuracySliderVideo.value;
    });

    // Open external links via browser.tabs.create so they work reliably on Firefox for Android.
    document.addEventListener('click', (event) => {
        const link = event.target.closest('a[href]');
        if (!link) return;
        const url = link.getAttribute('href');
        if (!url || !/^https?:/i.test(url)) return;
        event.preventDefault();
        browser.tabs.create({ url }).catch((error) => {
            console.error('Error opening link:', error);
        });
    });
});

let loadedSettings;

async function saveCheckboxStates() {
    const pordaAppStatus = document.getElementById('porda-status').checked;
    const isDetectMale = document.getElementById('male').checked;
    const isDetectFemale = document.getElementById('female').checked;
    const isDetectAds = false; // document.getElementById('ads').checked; // Hidden: Ads blocker removed
    const isDetectImage = document.getElementById('image').checked;
    const isDetectVideo = document.getElementById('video').checked;

    const isObjectCoverBlur = document.getElementById('object-cover-blur').checked;
    const isObjectCoverColor = document.getElementById('object-cover-color').checked;
    const isBgImgColor = document.getElementById('full-img-color').checked;
    const isFullImgBlur = false; // document.getElementById('full-img-blur').checked;
    const accuracyScore = document.getElementById('accuracy-slider').value;
    const colorPickerValue = document.getElementById('color-picker').value;
    const isRoundBox = document.getElementById('roundbox').checked;

    const isObjectCoverBlurVideo = document.getElementById('object-cover-blur-video').checked;
    const isObjectCoverColorVideo = document.getElementById('object-cover-color-video').checked;
    const isObjectCoverBgVideo = document.getElementById('img-bg-color-video').checked;
    const accuracyScoreVideo = document.getElementById('accuracy-slider-video').value;
    const colorPickerValueVideo = document.getElementById('color-picker-video').value;
    const isRoundBoxVideo = document.getElementById('roundbox-video').checked;

    const isInitiallyImgBlur = document.getElementById('initially-img-blur').checked;
    const isBlockAllImage = document.getElementById('block-all-image').checked;

    const targetClasses = [];
    if (isDetectMale) targetClasses.push(0); // body, face, head classes will be always default
    if (isDetectFemale) targetClasses.push(1); // body, face, head classes will be always default
    const accuracyScoreNumber = parseInt(accuracyScore);
    const accuracyScoreNumberVideo = parseInt(accuracyScoreVideo);

    const whitelist = [...(loadedSettings?.whitelist || [])];
    const isWhitelisted = document.getElementById('whitelist').checked ? false : true;
    const hostname = document.getElementById('hostname').textContent.trim();
    if (isWhitelisted && hostname && !whitelist.includes(hostname)) {
        whitelist.push(hostname);
    }
    else if (!isWhitelisted && whitelist.includes(hostname)) {
        const index = whitelist.indexOf(hostname);
        whitelist.splice(index, 1);
    }

    const pordaSettings = {
        pordaAppStatus: pordaAppStatus,
        isDetectMale: isDetectMale,
        isDetectFemale: isDetectFemale,
        isDetectAds: isDetectAds,
        isDetectImage: isDetectImage,
        isDetectVideo: isDetectVideo,

        isObjectCoverBlur: isObjectCoverBlur,
        isObjectCoverColor: isObjectCoverColor,
        isBgImgColor: isBgImgColor,
        isFullImgBlur: isFullImgBlur,
        accuracyScore: accuracyScore,
        accuracyScoreNumber: accuracyScoreNumber,
        colorPickerValue: colorPickerValue,
        isRoundBox: isRoundBox,

        isObjectCoverBlurVideo: isObjectCoverBlurVideo,
        isObjectCoverColorVideo: isObjectCoverColorVideo,
        isObjectCoverBgVideo: isObjectCoverBgVideo,
        colorPickerValueVideo: colorPickerValueVideo,
        accuracyScoreVideo: accuracyScoreVideo,
        accuracyScoreNumberVideo: accuracyScoreNumberVideo,
        isRoundBoxVideo: isRoundBoxVideo,

        isInitiallyImgBlur: isInitiallyImgBlur,
        isBlockAllImage: isBlockAllImage,

        targetClasses: targetClasses,
        whitelist: whitelist
    };

    try {
        await browser.storage.sync.set({ pordaSettings: pordaSettings });
        // Let the background page know about the new settings
        await browser.runtime.sendMessage({
            type: "updateSettings",
            updatedSettings: pordaSettings,
        });
    } catch (error) {
        console.error('Error saving settings:', error);
    }
}

async function loadCheckboxStates() {
    try {
        const response = await browser.runtime.sendMessage({ type: 'getStoredSettings' });
        loadedSettings = response?.settings || getDefaultSettings();
        const note = document.getElementById('android-video-note');
        if (note) note.style.display = response?.videoSupported === false ? 'block' : 'none';

        document.getElementById('porda-status').checked = loadedSettings.pordaAppStatus;
        document.getElementById('male').checked = loadedSettings.isDetectMale;
        document.getElementById('female').checked = loadedSettings.isDetectFemale;
        // document.getElementById('ads').checked = loadedSettings.isDetectAds; // Hidden: Ads blocker removed
        document.getElementById('image').checked = loadedSettings.isDetectImage;
        document.getElementById('video').checked = loadedSettings.isDetectVideo;
        document.getElementById('object-cover-blur').checked = loadedSettings.isObjectCoverBlur;
        document.getElementById('object-cover-color').checked = loadedSettings.isObjectCoverColor;
        document.getElementById('roundbox').checked = loadedSettings.isRoundBox;
        //document.getElementById('full-img-blur').checked = loadedSettings.isFullImgBlur;
        document.getElementById('full-img-color').checked = loadedSettings.isBgImgColor;
        document.getElementById('accuracy-slider').value = loadedSettings.accuracyScoreNumber;
        document.getElementById('accuracy-value').textContent = loadedSettings.accuracyScore;
        document.getElementById('color-picker').value = loadedSettings.colorPickerValue;

        document.getElementById('object-cover-blur-video').checked = loadedSettings.isObjectCoverBlurVideo;
        document.getElementById('object-cover-color-video').checked = loadedSettings.isObjectCoverColorVideo;
        document.getElementById('img-bg-color-video').checked = loadedSettings.isObjectCoverBgVideo;
        document.getElementById('roundbox-video').checked = loadedSettings.isRoundBoxVideo;
        document.getElementById('accuracy-slider-video').value = loadedSettings.accuracyScoreNumberVideo;
        document.getElementById('accuracy-value-video').textContent = loadedSettings.accuracyScoreVideo;
        document.getElementById('color-picker-video').value = loadedSettings.colorPickerValueVideo;

        document.getElementById('initially-img-blur').checked = loadedSettings.isInitiallyImgBlur;
        document.getElementById('block-all-image').checked = loadedSettings.isBlockAllImage;

        // Get the current hostname and load whitelist status
        let tabs = await browser.tabs.query({ active: true, currentWindow: true });
        if (!tabs.length) {
            tabs = await browser.tabs.query({ active: true, lastFocusedWindow: true });
        }
        if (!tabs.length) {
            tabs = await browser.tabs.query({ active: true });
        }
        const currentTab = tabs[0] ?? null;
        let hostname = "";
        try {
            if (currentTab?.url) hostname = new URL(currentTab.url).hostname;
        } catch (error) {
            // URL is unavailable on some internal pages.
        }
        document.getElementById('hostname').textContent = hostname;

        const whitelistToggle = document.getElementById('whitelist');
        const whitelist = loadedSettings.whitelist || [];
        whitelistToggle.disabled = !hostname;
        whitelistToggle.checked = hostname ? !whitelist.includes(hostname) : true;
    } catch (error) {
        console.error('Error loading settings:', error);
    }
}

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
        colorPickerValue: '#B4B4B4',
        isRoundBox: true,
        isBgImgColor: false,
        isFullImgBlur: false,
        accuracyScore: "40",
        accuracyScoreNumber: 40,

        isObjectCoverBlurVideo: true,
        isObjectCoverColorVideo: false,
        isObjectCoverBgVideo: false,
        colorPickerValueVideo: '#B4B4B4',
        isRoundBoxVideo: true,
        accuracyScoreVideo: "55",
        accuracyScoreNumberVideo: 55,

        isInitiallyImgBlur: true,
        isBlockAllImage: false,

        targetClasses: [1],
        whitelist: []
    };
    return defaultSettings;
}
