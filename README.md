# ChatGPT Cleaner Manager

Firefox extension for managing chats, files, and images in [ChatGPT](https://chatgpt.com).

## Features

- **Files / img Cleaner** — filter library files and images, bulk download at once all selected items in a ZIP archive, list or delete: move selected items to the trash
- **Trash Cleaner** — restore or permanently delete selected files and images from the trash.
- **Chat Cleaner** — analyze and delete selected sidebar chats, with automatic loading of older chats.
- Date filters for chats and files before a date, on a specific day, or within a date range, with name search and sortable results.
- Export lists to HTML using the selected sort order.
- Interface available in 12 languages, with multiple color themes.

## Installation

[Install ChatGPT Cleaner Manager from Mozilla Add-ons](https://addons.mozilla.org/fr/firefox/addon/chatgpt-cleaner-manager/).

Version **1.20.13** requires Firefox 140 or later.

You can also test the source locally with a temporary one session install, 
download and extract this repository, open `about:debugging#/runtime/this-firefox` in your browser , click **Load Temporary Add-on**, and select `manifest.json`. 
This temporary installation lasts until Firefox restarts.

## Usage

Sign in to ChatGPT, then click the extension icon in the Firefox toolbar. Choose a tab and the desired dates, then click **Analyze**. Chat Cleaner loads older chats automatically as needed. Review the results and select the items you want to process before confirming the action.

Deleting chats and permanently deleting items from the trash are irreversible. The extension uses internal ChatGPT interfaces, which may change and require an extension update.

## Data

Operations use your active ChatGPT session in Firefox. Your language and theme preferences are stored locally. Downloads use ChatGPT and the storage domains allowed in the manifest.

## Support

[Support me on Ko-fi](https://ko-fi.com/T0J72545CL)

## Gallery

Click an image to open the gallery and browse full-size screenshots.

<p align="center">
  <a href="https://athor.github.io/ChatGPT-Web-Cleaner-Manager/#image-1">
    <img width="128" alt="ChatGPT Cleaner Manager logo" src="icons/cleaner-128.png" />
  </a>
</p>

<p align="center">
  <a href="https://athor.github.io/ChatGPT-Web-Cleaner-Manager/#image-2">
    <img width="300" alt="Date filters" src="img/0.jpg" />
  </a>
  <a href="https://athor.github.io/ChatGPT-Web-Cleaner-Manager/#image-3">
    <img width="300" alt="Files and images — results" src="img/1.jpg" />
  </a>
  <a href="https://athor.github.io/ChatGPT-Web-Cleaner-Manager/#image-4">
    <img width="300" alt="File list exported to HTML" src="img/2.jpg" />
  </a>
  <a href="https://athor.github.io/ChatGPT-Web-Cleaner-Manager/#image-5">
    <img width="300" alt="Trash Cleaner — restore and delete" src="img/3.jpg" />
  </a>
  <a href="https://athor.github.io/ChatGPT-Web-Cleaner-Manager/#image-6">
    <img width="300" alt="Chat Cleaner — chat selection" src="img/4.jpg" />
  </a>
  <a href="https://athor.github.io/ChatGPT-Web-Cleaner-Manager/#image-7">
    <img width="300" alt="Chat Cleaner — white theme" src="img/5.jpg" />
  </a>
  <a href="https://athor.github.io/ChatGPT-Web-Cleaner-Manager/#image-8">
    <img width="300" alt="Chat Cleaner — light blue theme and color picker" src="img/6.jpg" />
  </a>
  <a href="https://athor.github.io/ChatGPT-Web-Cleaner-Manager/#image-9">
    <img width="300" alt="Chat Cleaner — dark blue theme" src="img/7.jpg" />
  </a>
  <a href="https://athor.github.io/ChatGPT-Web-Cleaner-Manager/#image-10">
    <img width="300" alt="Chat Cleaner — dark gray theme" src="img/8.jpg" />
  </a>
</p>
