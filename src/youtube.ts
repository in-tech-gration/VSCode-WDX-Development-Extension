import * as vscode from 'vscode'; // VSCode Extensibility API
import { promptForApiKey } from './utils/utils';
import https from "node:https";
import xml2js from "xml2js";

const API_KEY_NAME = "youtubeApiKey";

/**
 * The captured groups are:
  - protocol
  - subdomain
  - domain
  - path
  - video code
  - query string
 */
const ytRegex = (text: string) => {

  const regex = /^((?:https?:)?\/\/)?((?:www|m)\.)?((?:youtube(-nocookie)?\.com|youtu.be))(\/(?:[\w\-]+\?v=|embed\/|live\/|v\/)?)([\w\-]+)(\S+)?$/;
  const match = text.match(regex);

  let playlist = null;

  // TODO: Playlist?
  // if (match[6] === "playlist") {
  //   if (match[7].indexOf("?list=") === 0) {
  //     playlist = match[7].split("?list=")[1];
  //   }
  // }

  if (match) {
    return {
      url: match[0],
      protocol: match[1],
      subdomain: match[2],
      domain: match[3],
      playlist: playlist ? playlist : undefined,
      path: match[5],
      vid: match[6]
    };
  }

  return null;

}

function formatDate(iso8601String: string) {
  const parsedDate = new Date(iso8601String);
  const day = parsedDate.getUTCDate().toString().padStart(2, "0");
  const month = (parsedDate.getUTCMonth() + 1).toString().padStart(2, "0");
  const year = parsedDate.getUTCFullYear();
  const formattedDate = `${day}/${month}/${year}`;
  return formattedDate;
}

function ytDurationToHHMMSS(duration: string) {

  const regex = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/;
  const matches = duration.match(regex);

  if (!matches) {
    return duration; // Return a default value if the format is invalid
  }

  const hours = parseInt(matches[1] || "0", 10);
  const minutes = parseInt(matches[2] || "0", 10);
  const seconds = parseInt(matches[3] || "0", 10);

  // Format the output as HH:MM:SS
  return [hours, minutes, seconds]
    .map((unit) => String(unit).padStart(2, "0"))
    .join(":");
}

const youTubeIdRegEx = /([a-z0-9_-]{11})/i;
const videoIdFromURLregExp = /^.*(youtu\.be\/|v\/|u\/\w\/|embed\/|watch\?v=|&v=)([^#&?]*).*/;

// 🚧 REMOVE ALL ts-ignore AND FIX TS Errors!

// GET YOUTUBE TRANSCRIPT
function secondsToHHMMSS(seconds) {

  return new Date(seconds * 1000).toISOString().slice(11, 19);

}

function youTubeTranscript2SRT(transcript) {

  let srt: string[] = [];

  transcript.forEach((t, index, array) => {

    const text = t._;
    const startTime = Number(t.$.start).toFixed();
    const duration = Number(t.$.dur).toFixed();
    const endTime = Number(startTime) + Number(duration);
    const startTimeInHHMMSS = secondsToHHMMSS(startTime);
    let endTimeInHHMMSS = secondsToHHMMSS(endTime);
    const isNotLastElement = index < array.length - 1;
    const nextStartTime = isNotLastElement ? Number(array[index + 1].$.start).toFixed() : Infinity;
    const srtIndex = index + 1;

    // FIX TIMING
    if (isNotLastElement && (endTime > Number(nextStartTime))) {

      // console.log({ endTime, nextStartTime });
      const nextStartTimeInHHMMSS = secondsToHHMMSS(nextStartTime);
      endTimeInHHMMSS = nextStartTimeInHHMMSS;

    }

    // START TIME                         --> END TIME
    // hours:minutes:seconds,milliseconds --> hours:minutes:seconds,milliseconds
    const srtLine = `${srtIndex}\n${startTimeInHHMMSS},0 --> ${endTimeInHHMMSS},0\n${text}`
    srt.push(srtLine);


  });

  const srtText = srt.join("\n\n");
  return srtText;

}

function getYouTubeVideoIdFromURL(url) {

  const match = url.match(videoIdFromURLregExp);

  if (match && match[2].length == 11) {
    return match[2];
  } else {
    return false;
  }

}

/**
 * Get captions for a given YouTube video and language (default: English).
 * Based on: https://medium.com/@aqib-2/extract-youtube-transcripts-using-innertube-api-2025-javascript-guide-dc417b762f49
 * @param {object} params _
 * @param {object} params.videoId - YouTube video ID
 * @param {object} params.language - Language code, e.g., "en", "hi"
 * @param {object} params.srt - Whether to output transcript in SRT format
 * @returns {Promise<Array<{ caption: string, startTime: number, endTime: number }>>} _
 */
async function getYoutubeTranscript({ videoId, language = "en", srt = false }) {

  const videoUrl = `https://www.youtube.com/watch?v=${videoId}`;

  // Step 1
  // @ts-ignore
  const html = await fetch(videoUrl).then(res => res.text());
  const apiKeyMatch = html.match(/"INNERTUBE_API_KEY":"([^"]+)"/);
  if (!apiKeyMatch) throw new Error("INNERTUBE_API_KEY not found.");
  const apiKey = apiKeyMatch[1];

  // Step 2
  // @ts-ignore
  const playerData = await fetch(`https://www.youtube.com/youtubei/v1/player?key=${apiKey}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      context: {
        client: {
          clientName: "ANDROID",
          clientVersion: "20.10.38"
        }
      },
      videoId
    })
  })
    .then(res => res.json())
    .catch(e => console.log(e));

  // Step 3
  const tracks = playerData?.captions?.playerCaptionsTracklistRenderer?.captionTracks;

  if (!tracks) {
    throw new Error("No captions found.");
  }

  const track = tracks.find(t => t.languageCode === language);
  let baseUrl;
  let hasCustomTrack = false;

  if (!track) {

    console.log(`No captions for language '${language}'.`);

    // const options = tracks.map(track => {
    //   const name = track.name.runs[0].text;
    //   return {
    //     value: track.languageCode,
    //     label: name,
    //     hint: track.languageCode,
    //   }
    // })

    // Please select another caption: `options`

    // const selectedTrack = tracks.find(t => {
    //   return t.languageCode === <SELECTED_LANGUAGE>;
    // })

    // console.log({ action, selectedTrack });
    // baseUrl = selectedTrack.baseUrl.replace(/&fmt=\w+$/, "");
    hasCustomTrack = true;
    return; // <-- REMOVE AFTER IMPLEMENTATION

  } else {

    baseUrl = track.baseUrl.replace(/&fmt=\w+$/, "");

  }

  // Step 4
  // @ts-ignore
  const xml = await fetch(baseUrl).then(res => res.text());
  const json = await xml2js.parseStringPromise(xml);
  let transcript = "";

  // SRT FORMAT:
  if (srt) {

    transcript = youTubeTranscript2SRT(json.transcript.text);

  } else {

    transcript = json.transcript.text.map(t => {
      return `${t._} `;
    }).join("");

  }

  // DECODE HTML ENTITIES
  const escapeMap = {
    '&quot;': '"',
    '&amp;': '&',
    '&#x27;': '\'',
    '&lt;': '<',
    '&gt;': '>',
    '&#x60;': '`',
    "&#39;": "'",
  };

  Object.entries(escapeMap).forEach(([code, value]) => {
    // @ts-ignore
    transcript = transcript.replaceAll(code, value);
  });

  return transcript;

}

// @description Get YouTube Transcript from ID or URL
async function initYouTubeTranscript(youTubeURLorId: string) {

  if (!youTubeURLorId) {
    return console.log("Missing YouTube URL or VideoID.");
  }

  let videoId = youTubeURLorId;

  if (videoId.startsWith("http")) {
    videoId = getYouTubeVideoIdFromURL(youTubeURLorId);
  }

  try {

    const transcript = await getYoutubeTranscript({
      videoId,
      language: "en",
      srt: true,
    });

    return transcript;

  } catch (error) {

    return String(error);

  }

}

export default function registerYouTubeCommand(context: vscode.ExtensionContext) {

  const reverseWordDisposable = vscode.commands.registerCommand('vscode-wdx-development-extension.youtube', async function () {

    // Get the active text editor
    const editor = vscode.window.activeTextEditor;

    if (!editor) {
      return;
    };

    // Retrieve API key from SecretStorage
    const apiKey = await context.secrets.get(API_KEY_NAME) || await promptForApiKey({
      context,
      key: API_KEY_NAME,
      keyLabel: "YouTube API"
    });

    if (!apiKey) {
      return;
    };

    const document = editor.document;
    const selection = editor.selection;

    // Get the word within the selection
    let youTube = document.getText(selection);
    let youTubeId = youTube;

    if (youTubeId.startsWith("https://")) {
      const vidObj = ytRegex(youTube);
      if (vidObj === null) {
        return;
      }
      youTubeId = vidObj.vid;
    }

    if (!youTubeIdRegEx.test(youTube)) {
      vscode.window.showErrorMessage(`Invalid YouTube ID: ${youTubeId}`);
      return console.log(`Invalid YouTube ID: ${youTubeId}`);
    }

    const URL = `https://www.googleapis.com/youtube/v3/videos?part=contentDetails%2C+snippet&id=${youTubeId}&key=${apiKey}`

    try {

      let data = "";

      https.get(URL, function (response) {

        // response.statusCode, response.headers
        response
          .on("data", append => {
            data += append
          })
          .on("error", e => {
            console.log(e);
            vscode.window.showErrorMessage(e.toString());
          })
          .on("end", () => {

            const json = JSON.parse(data);

            if (json.error) {
              return console.log(json.error.message);
            }

            const videoInfo = json.items[0];

            const ytTitle = videoInfo.snippet.title;
            const ytDuration = videoInfo.contentDetails.duration;
            const ytChannelTitle = videoInfo.snippet.channelTitle;
            const ytPublishedAt = videoInfo.snippet.publishedAt;
            const ytId = videoInfo.id;
            const ytTags = videoInfo.snippet.tags;
            // const defaultAudioLanguage = videoInfo.snippet.defaultAudioLanguage.split("-")[0];
            const ytDescription = videoInfo.snippet.description;
            // videoInfo.contentDetails.caption // BOOLEAN
            // const thumbnail_url = videoInfo.snippet.thumbnails.standard ? videoInfo.snippet.thumbnails.standard.url : videoInfo.snippet.thumbnails.high.url;

            if (!videoInfo) {
              console.log("Ops! Something went wrong.");
              return vscode.window.showErrorMessage("Ops! Something went wrong.");
            }

            // Write to Clipboard: output
            // console.log("Content copied to clipboard. Just use Ctrl+V to paste.", output);

            editor.edit(editBuilder => {
              editBuilder.replace(
                selection, `${youTube}\n${ytTitle}\nDuration: ${ytDurationToHHMMSS(ytDuration)}\nChannel: ${ytChannelTitle}\nPublished at: ${formatDate(ytPublishedAt)}`);
            });

          });

      }).on("error", e => {

        console.log(e);
        vscode.window.showErrorMessage(e.toString());

      });

    } catch (error) {

      console.log("Ops!", { error });

    }

  });

  context.subscriptions.push(reverseWordDisposable);

  // Get YouTube Transcript:
  const getYouTubeTranscript = vscode.commands.registerCommand('atlas-youtube-transcript', async () => {

    const editor = vscode.window.activeTextEditor;

    if (!editor) {
      return;
    };

    const selections = editor.selections;

    const results = await Promise.all(
      selections.map(async sel => {
        const ytID = editor.document.getText(sel);
        const result = await initYouTubeTranscript(ytID);
        return { sel, processed: result };
      })
    );

    editor.edit(editBuilder => {
      for (const r of results) {
        // @ts-ignore
        editBuilder.replace(r.sel, r.processed);
      }
    });


  });

  context.subscriptions.push(getYouTubeTranscript);

}