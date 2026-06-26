# Castaro Web Studio 0.1

This is a quick introduction to Castaro Web Studio. It has been tested under Windows only and should run in any common web browser.

## 1. Setup
The easiest way to set up Castaro Web Studio is to use XAMPP, a developer platform that contains a web server and a MySQL database server. As everything is running locally and only the result will be played or streamed, there should be no security risk using it. Download here:

https://sourceforge.net/projects/xampp/files/XAMPP%20Windows/

Ideally, download the portable version, and simply extract the zip or 7z file to c:\xampp. Under c:\xampp, a folder structure with folders like "htdocs" should appear. There is also a file "xampp-control.exe". Start it, and from there, start the Apache and MySQL server.

Then, delete the content of the htdocs folder and copy all the files from Castaro Web Studio to the htdocs folder.

That's almost it: Open your browser and go to "http://localhost", which will be your starting address from now on. You should see a welcome page for database setup. Just leave everything as is, press "Test connection and setup", and after a moment, you will finally see the mixer.

## 2. First steps - the manual radio station
Copy a few audio files to htdocs\Music. Ideally, if you have them, copy a few jingles to htdocs\Jingles.
On the right side of the mixer, you should already see them appearing. You can click on "Jingles" and see the content of that folder, there are additional folders, we will check them later.

Now, click on the note symbol under the level meter. Scan the music and then the jingles. The scan will import them into the database and additionally try to find the best fade-out for the automatic mode, using 8 different methods combined.

You can now drag&drop the files into faders and start them with the Play button, or, alternatively, with the function keys (F1 to F8). When a fader is stopped, Shift+Fx sets it back to its initial state. This way, you can produce manual output. Please note that when the output level shows green, this is not necessarily 100% loudness, as there should be a few db's room left for fading and cueing. You can right-click on a fader for resetting it aswell. The mixer should work on touch screens.


## 3. Creating an automated radio station

The idea is to create a program clock just like for a real radio station. You would define certain points in time for certain actions, like:

- At minute 0, play the news (a defined file from the files folder)
- At minute 2, play weather and traffic news (more files)
- At minute 3, play a random music title from the heavy rotation
- At minute 13, play a random music title from the heavy rotation
- etc.

If there is no definition, a random music title is played. You can define how long a title should not be played when it has been played out - e. g. 8 hours for a normal title and 90 minutes for a title in the rotation. You can define various rotations with different time definitions.

In addition to playing different simple element types, the most advanced it the combination element. With this, you can combine many elements in one block. You can have a news opener that continues to run in the background, while at second x the fader goes down automatically and playout of file 1 is starting, e. g. news headlines. You can play a few headlines, even put pauses of maybe 0.3 seconds between them, and then end with a stinger or cross fade to the next element. This way, you can build a professional sounding pipeline of content blocks.

The most interesting part is the creation of AI generated content. You have a content element that creates audio content from a defined text. The AI content element can do more - it scrapes a URL (e. g. your internal news source), puts it into a text field, sends this content to ChatGPT or Deepseek to create the final content, that is then being sent to Elevenlabs for audio creation. You can create content from 3 URLs at a time. If you choose to have the pre-defined "Newsblock" JSON format created by one of the bots, you can create various audio files at a time: The filename will be extended with the name of the part from the JSON (e. g. news.mp3 will be news-headline1.mp3, news-headline2.mp3 etc). This way, you can play around with them in combination elements using, pauses, jingles, music beds etc. You would put the AI content element right into the program clock, a few minutes before the playout - it will overwrite the existing files in the "files" folder that have already been pre-defined in the upcoming combination element.

Please find a "Newsblock" creation example at the end of the document.


## 4. Best practices
Create a standard program clock first. This is played out when no other is available for the selected hour. It can be pure music, music with jingles, maybe a few fixed points like rotation or a show opener. Choose the checkbox "Standard", hour 00 and no date. "Start at TOPT" means the program clock starts exactly at the top of the hour. If you want to avoid music just playing for a few seconds (e. g. a new music title starts at 59:52), then you can set "Broadcast Clock Start before TOTP (in seconds)" in general settings. Maybe you define a jingle or station song in your program clock starting at :59 and set the value to 40, so if the current music ends within 40 seconds left to the top of the hour, the new program clock will start immediately.

Create a test program clock where you can play around. You can set the date to 01.01.1900 so it will never be played. In that, you can experiment with AI content or combination elements and later copy them to your target program clock.

Create a program clock for any hour you want. Be careful that when a new program clock starts with news in the next hour, the news needs to be created before that, so put an AI content element for that in the hour before and make sure it's being reached (minute 59 is probably not the best value).

Create an AI content element and use the manual options at the bottom to create the first files. Then, in the program clock elements, you can select the files. Next time an AI generation takes place, the files are overwritten with current content, you don't need to create new elements.


## 5. Fades
This is a very complicated topic. In real life, a fade would depend on the end of the previous and the beginning of the next music title. As the next title is usually not even known, this is hard to achieve. Mostly, we can rely on the ending of the previous title, though. We usually have 4 types of fading:

- abrupt: No fading at all. The title (= mp3 file) really ends immediately, no more space or anything.
- fast: The title ends relatively fast, but there is always some hall or room at the end
- slow: The title ends a bit slower
- slowFadeOut: The title is slowly faded out over 8 or more seconds.

The import process detects the db values of the last 10 seconds and stores them in the database. From this and from various other mechanisms, it will detect the optimal value. Still, this is a process which is not 100% reliable, it will work for the beginning.

If you want to change the behavior, you can check and test it manually. Make sure that you have a few jingles in the Jingles folder that are also scanned. Then, double-click on the first item of the music list. You see several options there including the fade. You can test how this sounds clicking on the button for the last 13, 10 or 5 seconds, then you will hear the title as later in the program clock, with a random jingle behind. Choose the right option and press save. If you want to go through all music titles in the list, press "Save & Continue Bulk Testing" instead, the next title will be displayed. The radio buttons below are a filter for what is currently defined as fade. Please note that in the same window, you can also put a title to the rotations or define a type like Rock, Pop etc, that can be re-used in the program clocks later.


## 6. Settings
The settings are explained on the page itself. If you want to use AI content, you need API keys from the vendors that you can put in there.
For creating AI content, you MUST check "Create AI Content" on both the single AI content elements and in general settings aswell, which is an overall switch. It's the same checkbox that you can also find at the top of the mixer. This is to prevent unnecessary costs from forgetting to deactivate content creation.

## 7 Tipps & Tricks

Press Play at the top of the mixer to start playing the current program clock, and Stop for stopping it. When playing, the mixer is deactivated, when stopping, it's activated but the current element will continue to play. This way, you can seemlessly create "live" content inbetween and then restart the clock later.

The current program clock is always determined from it's settings. In the Live Settings window, you can go to "Clock" and drag another clock onto the "Current Broadcast Clock" part (above the mixer). The selected program clock will be played until the end of the hour then. The button "Delete LastPlayed" will delete all information when a file has been last played, it's basically a reset. Don't forget to activate "Create AI Content" in addition to the content elements in your program clock if you want to create any automatically.

The buttons "Mods", "News", "AdHoc" and "Beds" are just for convenience. You can drag & drop audio files on there for uploading, you don't necessarily need to do this manually via the respective folder. The "files" folder holds the files that are selected from the program clock elements, e. g. the AI generated ones.

In a combination element, be careful with "This is a Music Bed" and "A Music bed is running with this item". If there is a music bed, you would define "Start next item at second", meaning when the announcement starts, and you can reduce the current bed to -x db. If you start the fade a bit earlier before the next item (like "0.7" seconds), the fade doesn't sound so brutal. "Fade out 2 next" determines how the fade to the next item is done when the music bed ends. A music bed ends when the next item is not running with a music bed any more. You can always use the test button to hear the result. You can start the test from any of the combination items, just click on the one you would like to hear first. Note that the small "Save" button saves an item in the combination element, the big "Save" button saves the combination element itself. If unsure, just click both.

There's a URL http://localhost/nowplaying, which always shows the current music title, and if anything else is being played, the station name as defined in General Settings. You can use this for your external applications, like websites, or simply as an input URL for the application that streams to your streaming server, which will display the current title then.

If you stream the result to a streaming server, e. g. using the application "butt" that connects to Icecast, make sure that you choose the correct output device used under Windows: It's the standard device, unless you use the Castaro RadioSound Extension, then choose "CABLE Input" instead.


## 8. The Castaro RadioSound Extension

This is a little Windows application which simulates the "real" radio sound. The idea here was to configure it the absolute easiest way possible. You can download it from here:

https://castaro.winkenjohann.de

**Setup:**
Please install the newest "Virtual Cable" version first (from this external vendor: https://vb-audio.com/Cable/)
Then run the setup for Castaro Radio Extension
You will see an orange headphone symbol as tray-icon at the right of the taskbar
Right-click on that icon and choose your sound - it will most probably be "Pop"
Notice how the sound changes - it will sound strange compared directly to the original, but much louder and wider than before. 

The tool has 5 typical settings. You can also modify them, if you want to. If you want to have 100% FM feeling, you can activate this aswell (which makes sound a little bit worse, as some highs might be cut off).

If you don't hear anything, right-click on the speaker icon and then on Sound Settings for Windows:
- When running (Headphones green), "CABLE Input" should be selected in the output section. 
- When not running (Headphones orange or app not started), the standard output device should be selected.

Unfortunately, the switch mechanism doesn't always work properly when the application is stopped the hard way, e. g. by shutting down Windows.


## 9. More

Any prompt can create AI content in any format, that you can send to the AI voices vendor then. This prompt however is optimized for Castaro Web Studio, as it recognizes the JSON and will create several individual mp3 files from it, which is extremely helpful. This is just an example - you can additionally prompt for 2 short headlines and the current weather from scraped content source 2 or whatever. Let's go:

```
You are a professional radio news presenter for a young audience between 25 and 49 years old.

TASK:
Create a news feed from local news with 6 news items for a radio broadcast.

SOURCES:
IMPORTANT:

Use only the texts listed above under “Scraped Content Source 1”.

FORMAT:
Do not output the content as plain text, but as a JSON file containing the following fields:
Format (the value is static, always "Newsblock")
Introduction (contains a static text: "My name is Elliot Radiomaker, and here is the news.")
News1
News2
News3
News4
News5
News6

REQUIREMENTS FOR THE NEWS ITEMS:

For each news item:

maximum of 5 short sentences
easy to understand when spoken
suitable for radio
active voice
no complicated subordinate clauses
no colons, only full sentences.

If necessary:
maximum of 1 additional background sentence
No moderation.
No greeting.
No farewell.
No source references.
No URLs.
No hints like "according to media reports".
No emojis.
No Markdown formatting.
No hyphens.
Only one news item per news block.

IMPORTANT:
Output only broadcast-ready presenter text.
No additional explanations.
No metadata.
No comments.
No special characters like quotation marks before the actual JSON.
No text outside the actual presenter text.
```


## 10. Roundup

I hope you will have fun with these applications and find them as useful as I do. If you have ideas to optimize it, don't hesitate to contact me. As this is a hobby project, I can't promise that I can implement such changes, of course. Let's see...

