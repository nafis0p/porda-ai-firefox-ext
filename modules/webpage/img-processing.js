import {
    blurObjectImg,
    colorObjectImg,
    bgColorObjectImg,
} from "./renderBoxImg.js";
let pordaSettings = [];
const getSenderTabInfo = async () => {
    const response = await browser.runtime.sendMessage({ type: "getSenderTab" });
    if (!response) {
        throw new Error("Sender tab not available");
    }
    return response;
};
export const updateSettingsImgProcessing = (settings) => {
    pordaSettings = settings;
    //console.log("setting updated in Nodeprocessing")
};
// Background event pages can be killed by Android while an image is queued or
// being inferred; without a watchdog the image stays blurred forever.
const IMG_TASK_TIMEOUT_MS = 20000;
const MAX_IMG_RETRIES = 2;
const pendingImgTasks = new Map(); // taskId -> { node, imgSrc, timeoutId, retries }

const finishImgTask = (taskId) => {
    const task = pendingImgTasks.get(taskId);
    if (!task) return null;
    clearTimeout(task.timeoutId);
    pendingImgTasks.delete(taskId);
    return task;
};

const sendImgBackground = (imgInfo, node, retries = 0) => {
    const taskId = imgInfo.taskid;
    const timeoutId = setTimeout(() => {
        const task = finishImgTask(taskId);
        if (!task || task.retries >= MAX_IMG_RETRIES) return;
        task.node.dataset.UnderProcessing = "false";
        delete task.node.dataset.PordaTaskId;
        sendImgForDetection(task.node, task.imgSrc, null, true, task.retries + 1);
    }, IMG_TASK_TIMEOUT_MS);
    pendingImgTasks.set(taskId, { node, imgSrc: imgInfo.src, timeoutId, retries });

    browser.runtime
        .sendMessage({ type: "detectImg", image: imgInfo })
        .catch((error) => {
            finishImgTask(taskId);
            console.error("PordaAI: could not send image for detection:", error);
        });
};


const createCanvas = (width, height) => {
    if (typeof OffscreenCanvas === "function") {
        try {
            const canvas = new OffscreenCanvas(width, height);
            if (canvas.getContext("2d")) return canvas;
        } catch (_) {}
    }
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas;
};

async function drawImage(nodeSrc, newWidth, newHeight) {
    const imgDrawingCanva = createCanvas(newWidth, newHeight);
    const imgDrawingCtx = imgDrawingCanva.getContext("2d");

    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = nodeSrc;

    await img.decode();

    imgDrawingCtx.drawImage(img, 0, 0, newWidth, newHeight);

    try {
        const blob = imgDrawingCanva.convertToBlob
            ? await imgDrawingCanva.convertToBlob({
                  type: "image/jpeg",
                  quality: 0.5,
              })
            : await new Promise((resolve, reject) =>
                  imgDrawingCanva.toBlob(
                      (b) => (b ? resolve(b) : reject(new Error("toBlob failed"))),
                      "image/jpeg",
                      0.5
                  )
              );

        const framedataurl = URL.createObjectURL(blob);
        return framedataurl;
    } catch (error) {
        console.error(
            "Canvas is tainted due to cross-origin restrictions:",
            error
        );
        return null;
    }
}

const generateUUID = async () => {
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

const viewPosition = (elem) => {
  const rect = elem.getBoundingClientRect();
  return (
    rect.top >= 0 &&
    rect.left >= 0 &&
    rect.bottom <= (window.innerHeight || document.documentElement.clientHeight) &&
    rect.right <= (window.innerWidth || document.documentElement.clientWidth)
  );
};


export const sendImgForDetection = async (
    node,
    imgSrc = null,
    isBackgroundImg = null,
    forceNewTask = false,
    retries = 0
) => {
    //node.style.opacity = '0';
    try {
        let senderTabResponse;

        senderTabResponse = await getSenderTabInfo();
        node.dataset.currentTabid = senderTabResponse.tabId;
        node.dataset.currentTaburl = senderTabResponse.url;
 
        let nodeSrc;
        if (imgSrc) {
            nodeSrc = imgSrc;
        } else {
            nodeSrc = node.hasAttribute("src")
                ? node.src
                : node.getAttribute("srcset");
            if (!nodeSrc) {
                // Check for xlink:href (for older SVGs)
                nodeSrc = node.getAttributeNS(
                    "http://www.w3.org/1999/xlink",
                    "href"
                );
                // Check for href (for modern SVGs, SVG 2)
                if (!nodeSrc) {
                    nodeSrc = node.getAttribute("href");
                }
            }
        }

        node.dataset.PordaOriginalSrc = nodeSrc;

        const shouldDetectImg =
            pordaSettings.pordaAppStatus &&
            pordaSettings.isDetectImage &&
            (pordaSettings.isDetectMale || pordaSettings.isDetectFemale);
        if (!shouldDetectImg) {
            //node.style.opacity = '1';
            node.style.filter = "none";
          
            node.dataset.PordaCondition = "Detection Off";
          

        node.classList.add("porda-no-filter");
        node.classList.remove("porda-filter");
            return;
        }
        node.classList.add("porda-checked")
        node.classList.add("porda-filter")
        node.dataset.UnderProcessing = "true";
        let taskID;
        if (!forceNewTask && node.dataset.PordaTaskId) {
            taskID = node.dataset.PordaTaskId;
        } else {
            taskID = await generateUUID();
            node.dataset.PordaTaskId = taskID;
        }

        // Page-generated blob:/data: URLs exist only in the content script's
        // origin; send the bytes so the background page can decode them.
        let imagePayload = null;
        if (/^(blob:|data:)/i.test(nodeSrc)) {
            try {
                const response = await fetch(nodeSrc);
                if (response.ok) imagePayload = await response.blob();
            } catch (_) {}
        }

        const imgInfo = {
            src: nodeSrc,
            width: node.width || node.naturalWidth,
            height: node.height || node.naturalHeight,
            tabid: senderTabResponse.tabId,
            taburl: senderTabResponse.url,
            taskid: taskID,
            viewPosition: node.getBoundingClientRect().top,
            imagePayload,
        };

        sendImgBackground(imgInfo, node, retries);

        node.dataset.UnderProcessing = "true";
        node.dataset.PordaCondition = "Seding to background";

    } catch (e) {
        node.dataset.PordaCondition = `Got Error while processing ${e}`;
    } 
};




browser.runtime.onMessage.addListener((message) => {
    if (message?.type !== "imgDetectionResult") {
        return;
    }

    // Use setTimeout to avoid blocking and handle async operations properly
    setTimeout(() => {
        putCover(message);
    }, 0);

    return Promise.resolve({ received: true });
});

const putCover = async (response) => {

    const taskId = response.taskId;
    finishImgTask(taskId);
    const finalResult = response.result
    const result = finalResult[0];
    const settings = finalResult[1];
    const isBackgroundImg = false;
    let node;
 
  node = document.querySelector(`[data--porda-task-id='${taskId}']`);
  if (!node)
  {
    // console.log("Node not found", result, "taskId:", taskId);
    return;
  }
//   console.log("Node found", result, "taskId:", taskId);


  node.dataset.UnderProcessing = "false";

    if (!settings.pordaAppStatus) {
        //node.style.opacity = '1';
        node.style.filter = "none";
       
          node.classList.add("porda-no-filter");
  node.classList.remove("porda-filter");

        node.dataset.PordaCondition = "ImgDetectionOff";
        //console.log("ImageDeetectionOff")
        return;
    }

    if (result === "detectedAlready") {
        //node.style.opacity = '1';
        node.style.filter = "none";
          node.classList.add("porda-no-filter");
  node.classList.remove("porda-filter");

     
        return;
    }
    if (result === "error") {
        delete node.dataset?.PordaCondition;
        delete node.dataset?.pordaDone;
        delete node.dataset?.PordaResult;
        delete node.dataset?.currentTabid;
        delete node.dataset?.currentTaburl;
        return;
    }

    if (result === "request-reobserve") {
        node.dataset.PordaCondition = "request-reobserve";
        node.dataset.PordaStep = "got-result-request-reobserve";

        delete node.dataset?.pordaDone;
        delete node.dataset?.PordaResult;
        delete node.dataset?.currentTabid;
        delete node.dataset?.currentTaburl;
        return;
    } else if (result === "ImageDetectionOff") {
        //node.style.opacity = '1';
                  node.classList.add("porda-no-filter");
  node.classList.remove("porda-filter");

        node.dataset.PordaCondition = "ImgDetectionOff";
        //console.log("ImageDeetectionOff")
        return;
    } else if (!Array.isArray(result) || result.length < 4) {
        delete node.dataset?.PordaCondition;
        delete node.dataset?.pordaDone;
        delete node.dataset?.PordaResult;
        return;
    } else {
        let boxes_data = Object.values(result[0]);
        let scores_data = Object.values(result[1]);
        let classes_data = Object.values(result[2]);
        const ratio = Object.values(result[3]);
        let xRatio = ratio[0];
        let yRatio = ratio[1];

        let filtered_boxes = [];
        let hasObject = false;

        for (let i = 0; i < scores_data.length; ++i) {
            let score = scores_data[i] * 100;
            if (
                settings.targetClasses.includes(classes_data[i]) &&
                score > settings.accuracyScoreNumber
            ) {
                hasObject = true;
                let [y1, x1, y2, x2] = boxes_data.slice(i * 4, (i + 1) * 4);
                filtered_boxes.push(y1);
                filtered_boxes.push(x1);
                filtered_boxes.push(y2);
                filtered_boxes.push(x2);
            }
        }

        if (hasObject) {
  
        }
        if (!hasObject) {
  
        node.dataset.PordaResult = "NoTargetedObjectFound";
        node.dataset.pordaDone = "true";
        node.dataset.PordaCondition = "Detected";
        node.style.filter = "none";
        node.classList.add("porda-no-filter");
        node.classList.remove("porda-filter");
            
            return;
        } else if (
            settings.isFullImgBlur ||
            node.width < 100 ||
            node.naturalWidth < 100
        ) {
            const blurKernel = parseInt(node.width / 25);
            const blurKernel2 = blurKernel < 5 ? 5 : blurKernel;
            //node.style.opacity = '1';
                    node.style.filter = "none";
        node.classList.remove("porda-filter");
            node.style.filter = `blur(${blurKernel2}px)`;
            node.dataset.PordaResult = "FullImgBlur";
            node.dataset.PordaCondition = "Detected";
            //console.log("FullImgBlur")
            return;
        }

        else if (settings.isObjectCoverBlur) {
            await blurObjectImg(
                node,
                filtered_boxes,
                xRatio,
                yRatio,
                isBackgroundImg
            );
            node.dataset.PordaResult = "ObjectBlur";
            return;
        } else if (settings.isObjectCoverColor) {
            await colorObjectImg(
                node,
                filtered_boxes,
                xRatio,
                yRatio,
                settings.isRoundBox,
                settings.colorPickerValue
            );
            node.dataset.PordaResult = "ObjectColor";
            return;
        } else if (settings.isBgImgColor) {
            await bgColorObjectImg(
                node,
                filtered_boxes,
                xRatio,
                yRatio,
                settings.isRoundBox
            );
            node.dataset.PordaResult = "BgImgColor";
            return;
        }
        
    }
};


