import { detectOnImg } from "./detection-manager.js";

export default class ImgCacheBuffer {
    constructor(pordaSettings) {
        // this.makeDetection = pordaDetect;
        this.settings = pordaSettings;

        this.cache = {}; //Can be loaded from storage
        this.limit = 2000;
        this.minCountNotToEvict = 10;
        this.minTimeNotToEvict = 120000; //2min
        this.maxTimeToEvict = 17280000; //2days

        this.savingCache = 20;
        this.savingImgCount = 0;
        this._saveTimer = null;
        this.cacheReady = this.loadCache(); // load saved cache from browser.storage.local

        this.originalImgQueue = [];
        this.loadedImgQueue = [];
        this.maxLoadedImgLimit = 20;
        this.currentLoadCount = 0;
        this.maxDetectionLimit = 1;
        this.currentDetectionCount = 0;
        this.isCurrentlyDetecting = false;

        this.isfirstDetecting = false;

        this.loadingQueue = [];
        this.detectionQueue = [];
        this.queuingStarted = false;
        this.activeProcessing = 0;
        this.activeLoading = 0;
        this.maxLoading = 50;
        this.maxProcessing = 1;
    }
    updateSettings(newSettings) {
        this.settings = { ...this.settings, ...newSettings };
    }

    scheduleSaveCache() {
        if (this._saveTimer) return;
        // Short debounce: Android can kill the background event page at any time.
        this._saveTimer = setTimeout(() => {
            this._saveTimer = null;
            this.saveCache();
        }, 500);
    }

    async saveCache() {
        try {
            await browser.storage.local.set({ pordaAiImageCache: this.cache });
        } catch (error) {
            console.warn("PordaAI: could not save image cache:", error);
        }
    }

    async loadCache() {
        try {
            const stored = await browser.storage.local.get(["pordaAiImageCache"]);
            if (stored?.pordaAiImageCache && typeof stored.pordaAiImageCache === "object") {
                this.cache = stored.pordaAiImageCache;
                return;
            }
            // One-time fallback if migrating from legacy localStorage cache.
            if (typeof localStorage !== "undefined") {
                const legacy = localStorage.getItem("pordaAiImageCache");
                if (legacy) {
                    const parsed = JSON.parse(legacy);
                    if (parsed && typeof parsed === "object") {
                        this.cache = parsed;
                        this.saveCache();
                    }
                    localStorage.removeItem("pordaAiImageCache");
                }
            }
        } catch (error) {
            console.warn("PordaAI: could not load image cache:", error);
            this.cache = {};
        }
    }

    async clearCache() {
        this.cache = {};
        try {
            await browser.storage.local.remove("pordaAiImageCache");
        } catch (_) {}
    }

    getCachedImage(imageSrc) {
        const cachedItem = this.cache[imageSrc];
        if (cachedItem) {
            cachedItem[1]++; // Update access count
            cachedItem[2] = Date.now(); // Update last accessed timestamp
            return cachedItem;
        }
        return null;
    }

    getCachedImage2(imageSrc) {
        if (this.cache.hasOwnProperty(imageSrc)) {
            this.cache[imageSrc][1]++;
            this.cache[imageSrc][2] = Date.now();
            //console.log("==============IMg from chached==================");
            return this.cache[imageSrc];
        }
        return null;
    }
    async saveLastImageToCache(imageSrc, result) {
        this.savingImgCount += 1;
        this.cache[imageSrc] = [result, 1, Date.now()];
        this.evictUnnecessaryImages();

        if (this.savingImgCount >= this.savingCache) {
            this.savingImgCount = 0;
            await this.saveCache();
        } else {
            // Persist promptly so Android MV3 event-page teardown does not lose recent results.
            this.scheduleSaveCache();
        }
    }

    evictUnnecessaryImages() {
        const cacheKeys = Object.keys(this.cache);
        if (cacheKeys.length > this.limit) {
            // Check if eviction is necessary
            const now = Date.now();
            for (const [img, [_, count, lastSeen]] of Object.entries(
                this.cache
            )) {
                const timePassed = now - lastSeen;
                if (timePassed > this.minTimeNotToEvict) {
                    if (
                        count < this.minCountNotToEvict ||
                        timePassed > this.maxTimeToEvict
                    ) {
                        delete this.cache[img];
                    }
                }
            }
        }
    }

    async saveImageToCache(imageSrc, result) {
        let isEvicted = false;

        // Check if we need to evict images
        if (Object.keys(this.cache).length >= this.limit) {
            isEvicted = this.evictImages();
            if (isEvicted) {
                // Save the image to cache if one img is removed
                this.savingImgCount += 1;
                if (this.savingImgCount >= this.savingCache) {
                    this.saveCache();
                    this.savingImgCount = 0;
                    //console.log("chached Img Saving from storage");
                }

                //console.log("==============Saving img==================");
                this.cache[imageSrc] = [result, 1, Date.now()];
            } else {
                //console.log("======== Not Saving Img Limit is full and none is evicting ==========")
            }
        } else {
            // Save the image to cache if cache is still not filled
            this.savingImgCount += 1;
            if (this.savingImgCount >= this.savingCache) {
                this.saveCache();
                this.savingImgCount = 0;
                //console.log("chached Img Saving from storage");
            }
            //console.log("============== Saving img Chacing storage is still not filled ==================");
            this.cache[imageSrc] = [result, 1, Date.now()];
        }
    }

    // evictImages() {
    // 	let let_now_time = Date.now()

    //     for (let img in this.cache) {
    // 		const lastSeen=this.cache[img][2];
    // 		const  time_passed = let_now_time-lastSeen;
    // 		if (time_passed > this.minTimeNotToEvict) {

    // 			if (this.cache[img][1] < this.minCountNotToEvict){
    // 				delete this.cache[img];
    //             	return true;
    // 			}

    // 		}
    //         // if ((this.cache[img][1] < this.minCountNotToEvict) || (time_passed > this.minTimeNotToEvict)) {
    //         //     //console.log("==============Evicting==================");
    //         //     delete this.cache[img];
    //         //     return true;
    //         // }
    //     }
    //     return false;
    // }

    async sendMessageToTabWebpage(img, sender, result) {
        const tabId = sender.tab?.id;
        if (!Number.isInteger(tabId)) return;
        const options = Number.isInteger(sender.frameId)
            ? { frameId: sender.frameId }
            : {};
        try {
            await browser.tabs.sendMessage(
                tabId,
                {
                    type: "imgDetectionResult",
                    taskId: img.taskid,
                    result,
                },
                options
            );
        } catch (error) {
            // The tab may have been closed or navigated away while detecting.
        }
    }


    async checkCache(originalImg, sender) {
        await this.cacheReady;
        const cachedImage = this.getCachedImage(originalImg.src);
        if (cachedImage) {
            const result = [cachedImage[0], this.settings];
            this.sendMessageToTabWebpage(originalImg, sender, result);
            return true;
        }
        return false;
    }
    async checkOnlyCache(originalImg, responseFun) {
        await this.cacheReady;
        const cachedImage = this.getCachedImage(originalImg.src);
        if (cachedImage) {
            responseFun([cachedImage[0], this.settings]);
            return true;
        }
        responseFun(null);
        return false;
    }

    async enqueue(img, sender) {
        const isCache = await this.checkCache(img, sender);
        if (isCache) return;

        if (this.currentLoadCount >= this.maxLoadedImgLimit) {
            this.originalImgQueue.push([img, sender]);
        } else {
            this.loadThisImg(img, sender);
        }
        this.checkloadImage();
    }

    // Load an image if the load limit is not exceeded
    async checkloadImage() {
        if (
            this.originalImgQueue.length > 0 &&
            this.currentLoadCount <= this.maxLoadedImgLimit
        ) {
            this.loadThisImg(...this.originalImgQueue.shift());
        }
    }

    async loadThisImg(img, sender) {

        try {
            this.currentLoadCount++;
            const node = await this.loadImage(
                img.src,
                img.tabid,
                img.taburl,
                img.imagePayload
            );
            img.viewPosition
            this.loadedImgQueue.push([node, img, sender]);
             // Sort queue by viewPosition (top to bottom)
            this.loadedImgQueue.sort((a, b) => a[1].viewPosition - b[1].viewPosition);
        } catch (error) {
            const result = "error";
             this.sendMessageToTabWebpage(img,sender,[result, this.settings])
        } finally {
            this.currentLoadCount--;
            this.checkToDetectImg();
        }
    }

    async checkToDetectImg() {
        // console.log(this.currentDetectionCount);
        if (this.loadedImgQueue.length && this.currentDetectionCount < 3) {
            //} !this.isCurrentlyDetecting) {
            this.currentDetectionCount++;
            // console.log("detecting",this.currentDetectionCount);
            this.detectImg(...this.loadedImgQueue.shift());
        }
    }

    async isInCached(img) {
        const cachedImage = this.getCachedImage(img.src);
        if (cachedImage) {
            //responseFun([cachedImage[0], this.settings]);
            return true;
        }
        return false;
    }

    async detectImg(loaded, originalImg, sender) {
        this.isCurrentlyDetecting = true;

        try {
            // Firefox for Android gives every tab its own "window", so
            // tabs.query({active:true, currentWindow:true}) does not reliably
            // identify the tab that sent this image. Always detect for the
            // sender's tab; sendMessageToTabWebpage targets sender.tab.id.
            if (Object.prototype.hasOwnProperty.call(this.cache, originalImg.src)) {
                const cached = this.getCachedImage(originalImg.src);
                this.sendMessageToTabWebpage(originalImg, sender, [
                    cached[0],
                    this.settings,
                ]);
            } else {
                const result = await detectOnImg(loaded.source, loaded.ratio);
                this.sendMessageToTabWebpage(originalImg, sender, [
                    result,
                    this.settings,
                ]);
                if (Array.isArray(result)) {
                    this.saveLastImageToCache(originalImg.src, result);
                }
            }
        } catch (error) {
            console.error("Error in detectImg in Background", error);
            this.sendMessageToTabWebpage(originalImg, sender, [
                "error",
                this.settings,
            ]);
        } finally {
            loaded?.cleanup?.();
            this.isCurrentlyDetecting = false;

            if (this.currentDetectionCount < 1) {
                this.currentDetectionCount = 0;
            } else {
                this.currentDetectionCount--;
            }
            this.checkToDetectImg();
            this.checkloadImage();
        }
    }

    async loadImage(imgSrc, tabid, taburl, imagePayload = null) {
        const maxDimension = 320;

        const resizeImage = (imgWidth, imgHeight) => {
            let newWidth = imgWidth;
            let newHeight = imgHeight;
            const maxSize = Math.max(imgWidth, imgHeight);

            if (maxSize === imgWidth) {
                newWidth = maxDimension;
                const downscaleFactor = maxSize / maxDimension;
                newHeight = Math.max(1, Math.round(imgHeight / downscaleFactor));
            } else {
                newHeight = maxDimension;
                const downscaleFactor = maxSize / maxDimension;
                newWidth = Math.max(1, Math.round(imgWidth / downscaleFactor));
            }

            const ratio = maxSize / maxDimension;
            return { newWidth, newHeight, ratio };
        };

        const toLoadedCanvas = (source, rawWidth, rawHeight, cleanupSource = () => {}) => {
            try {
                let imgWidth = rawWidth;
                let imgHeight = rawHeight;
                if (imgWidth < 2 || imgHeight < 2) {
                    throw new Error("Image dimensions too small");
                }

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

                let drawWidth = Math.max(1, Math.round(imgWidth));
                let drawHeight = Math.max(1, Math.round(imgHeight));
                let ratio = null;

                if (imgWidth > 321 || imgHeight > 321) {
                    const resized = resizeImage(imgWidth, imgHeight);
                    drawWidth = resized.newWidth;
                    drawHeight = resized.newHeight;
                    ratio = resized.ratio;
                }

                const canvas = document.createElement("canvas");
                canvas.width = drawWidth;
                canvas.height = drawHeight;
                const ctx = canvas.getContext("2d");
                ctx.drawImage(source, 0, 0, drawWidth, drawHeight);

                return {
                    source: canvas,
                    ratio,
                    tabid,
                    taburl,
                    cleanup: () => {
                        canvas.width = 0;
                        canvas.height = 0;
                    },
                };
            } finally {
                cleanupSource();
            }
        };

        const decodeBlob = async (blob) => {
            if (typeof createImageBitmap === "function") {
                const bitmap = await createImageBitmap(blob);
                return toLoadedCanvas(bitmap, bitmap.width, bitmap.height, () => {
                    bitmap.close?.();
                });
            }
            const objectUrl = URL.createObjectURL(blob);
            const img = new Image();
            img.src = objectUrl;
            await img.decode();
            return toLoadedCanvas(img, img.width, img.height, () => {
                img.src = "";
                URL.revokeObjectURL(objectUrl);
            });
        };

        // Content scripts send bytes for page-generated blob:/data: images,
        // since a page's blob: URL cannot be resolved from the background page.
        if (imagePayload instanceof Blob) {
            return await decodeBlob(imagePayload);
        }
        if (imagePayload instanceof ArrayBuffer || ArrayBuffer.isView(imagePayload)) {
            return await decodeBlob(new Blob([imagePayload], { type: "image/jpeg" }));
        }
        if (typeof imagePayload === "string" && imagePayload.length > 0) {
            const img = new Image();
            img.src = imagePayload;
            await img.decode();
            return toLoadedCanvas(img, img.width, img.height, () => {
                img.src = "";
            });
        }

        // Preferred path: fetch using extension host_permissions so remote images
        // without Access-Control-Allow-Origin headers don't fail or taint the canvas.
        if (typeof fetch === "function" && /^https?:/i.test(imgSrc)) {
            try {
                const response = await fetch(imgSrc);
                if (response.ok) {
                    return await decodeBlob(await response.blob());
                }
            } catch (_) {
                // Fall back to HTMLImageElement loading below.
            }
        }

        const img = new Image();
        img.src = imgSrc;
        await img.decode();
        return toLoadedCanvas(img, img.width, img.height, () => {
            img.src = "";
        });
    }
}
