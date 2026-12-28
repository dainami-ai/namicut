# Make your own style

A style is a folder with six parts. Your agent reads it and edits your next video that way.

![A style in the Library](images/style-page.jpg)

1. **Sample**: a short finished video that shows the style, with sound.
2. **Look**: a page of plain words about colours, letters and movement.
3. **Scenes**: moving graphics whose words and pictures you can change.
4. **Sounds**: a few effects and at least one song.
5. **Instructions**: how your agent should edit with it, step by step.
6. **What you need**: what a person must bring, like a talking video or a screen recording.

## Start from a style you like

1. Open **Library**, then **Community**, and open a style.
2. Press **⋯**, then **Make a copy**. The copy is yours. It opens in **My Library**, ready for a new name.
3. Press **Edit** to change the name, the description and what people need. Under **Instructions**, press **Edit** to change the words your agent follows. Open a scene to say when to use it. While you edit, **Change video** on the film swaps it for one of your finished videos or a file from your computer. NamiCut keeps its own copy and takes the cover from it.

Your agent can do all of this too, and more. Connect it, turn on **Use and edit my Library**, and ask:

> Copy the Quiet Launch style and call it "Studio notes". Leave out the ask box and add the name tag from my open video.

> In "Studio notes", say that titles stay for three seconds. Keep the rest.

When you change the whole style, the agent also makes a new video for it. When you change one part, such as the song, it asks first.

The agent shows what will change before it saves. Every save is a new version, and **Undo** brings back the one before. The original stays as it was. Videos you already made keep the version they used.

## Start from a video you made

Open the finished video in NamiCut and ask:

> Turn this edit into a style called "Studio notes". Keep the layout, the title and the way it cuts. Leave out my footage and my name. Show me each scene with other words in it.

## Make it work for the next video

- Try every scene with a very short text and a very long one.
- Try it with a different talking video. A style that only fits one video is a template of that video.
- Write what to do when something is missing. "No real number? Skip this scene" stops invented numbers.
- Say how long a scene stays, and when to leave it out.
- Use only sounds, fonts and pictures you may share. Keep the font licences in the folder.

## Check the six parts

With the source code on your computer:

```sh
npm run check:style -- /path/to/your-style
```

A style you made in the app keeps its versions in `.nami-editor/packs/<name>/versions`. Check the newest folder there.

It names each part that is missing. Three mistakes are easy to make:

- **A picture that shows in the browser but not in NamiCut.** Every file a scene uses must be in its `files` list. Write each picture's name out in full in the scene, like `images/bike.webp`. A name put together while the scene runs is not found.
- **A scene called `menu`, `kit` or `sounds`.** The folder already uses those file names. Choose another.
- **A field with the same name as a colour.** The app turns every field into a CSS name. A text field called `line` wipes out a colour called `--line`.

The check cannot judge taste. Watch the sample with sound, then make one real video with the style.

To share it, see [Sharing a NamiCut collection](community-collections.md).
