/** RoSchool's beginner guides, read from the menu on their message. The text is based on the guides RoSchool sent us. */
const steps = (...lines) => lines.map(l => `- ${l}`).join('\n');
const lua = (...lines) => `\`\`\`lua\n${lines.join('\n')}\n\`\`\``;

export const GUIDES = {
  scripting: { label: 'Scripting', hint: 'Variables, text, true or false, and math', intro: 'Scripts tell your game what to do. Start with variables, which are names that remember something for you.', parts: [
    ['Make your first script', `In Roblox Studio, add a **Part**, press the plus sign next to it and pick **Script**. Then try this:\n${lua('local number = 5', 'print(number)')}\n\`local\` makes the variable, and \`print\` shows it in the **Output** window.`],
    ['Use text', `Text goes between quotation marks. You can write anything you want in there:\n${lua('local text = "Join our clubs"', 'print(text)')}`],
    ['True or false', `A **Boolean**, or bool, is either \`true\` or \`false\`:\n${lua('local isOpen = true', 'print(isOpen)')}`],
    ['Add some math', `This is how daily rewards and collecting money begin:\n${lua('local money = 10', 'print(money) -- 10', 'money = money + 50', 'print(money) -- 60')}`],
    ['Keep in mind', 'Capital letters matter. `money` and `Money` are two different variables, so write a name the same way every time.'],
  ] },
  building: { label: 'Building', hint: 'Parts, properties and plugins', intro: 'Building gets easier once you know the parts and the shapes you want to make.', parts: [
    ['Start with parts', 'You can use a **Block**, **Sphere**, **Wedge**, **Corner Wedge** and **Cylinder**. You’ll use a lot of them, so keep them in a folder.'],
    ['Learn the properties', steps('**Color**, **Material**, **Size** and **Shape** change how a part looks', '**Orientation** turns it to any angle, not only 45 or 90 degrees', 'Sizes can have decimals, so you can be exact')],
    ['Learn from other builds', 'Put a Toolbox model, such as a box, next to yours and look at how it was made.'],
    ['Plugins that save time', '**Brushtool**, **GapFill** and **ResizeAlign** are RoSchool’s top three.'],
    ['Keep in mind', 'Take your time. If a build doesn’t look right, don’t jump to a new idea. Work out which properties to change first. Detailed builds, like a horror game, take more practice.'],
  ] },
  modeling: { label: 'Modeling', hint: 'Your first steps in Blender', intro: 'RoSchool recommends Blender for making Roblox models. Download version 5, and you’ll start with a gray cube.', parts: [
    ['Look around', 'The **Collection** list shows what’s in your scene: a camera, a cube and a light. Hold the middle mouse button to turn the view. On a laptop, use two fingers, but a mouse is much easier.'],
    ['Change the cube', steps('Click it to select it', 'Press **G** to move it', 'Press **S** to make it bigger or smaller')],
    ['Make the keys yours', 'Open **Edit**, then **Preferences**, then **Keymap** to change the shortcuts.'],
    ['Save your work', 'Use **File**, then **Save**. To get another file type, use **File**, then **Export**. If Blender crashes, open it again and look under **File**, then **Recover**.'],
    ['Keep in mind', 'Have your idea ready before you start, and close programs you don’t need. Blender can crash when your computer is too busy.'],
  ] },
  animation: { label: 'Animation', hint: 'Walk and run cycles in Blender', intro: 'Before you start, decide which avatar you’ll animate, what it will do and how long the animation will be.', parts: [
    ['Set up', 'Download the Blender rig you want to animate, **R6** or **R15**. Open Blender, then open the rig’s file.'],
    ['Get ready to pose', 'Select the rig and switch from **Object Mode** to **Pose Mode**. Now you can move its bones with the arrows. Check that your keyframes work when you move a bone.'],
    ['Make a walk or run cycle', steps('Move the legs and arms a little at a time', 'Know what your first and last pose look like', 'Keep the feet on the floor, not through it')],
    ['Make it look alive', 'Don’t move only one part, because that looks stiff. Move the torso a bit too, so the character goes up and down with each step.'],
    ['Keep in mind', 'Blender has a lot of buttons. Think of each one as one tool, and learn them one by one.'],
  ] },
  vfx: { label: 'VFX', hint: 'Effects with particle emitters', intro: 'Most effects in Roblox Studio start with a **ParticleEmitter**. Add one to a part, and you’ll see small white dots flying out.', parts: [
    ['Change how it looks', steps('**LightEmission** and **LightInfluence**: how it glows, and how much the light around it matters', '**FlipbookLayout**: plays a picture made of several frames', '**Orientation**: which way the particles face')],
    ['Change how it moves', steps('**Lifetime**: how long each particle stays', '**Rate**: how many appear', '**Speed** and **SpreadAngle**: how fast and how wide they fly', '**Rotation** and **RotSpeed**: how they’re turned, and how fast they spin')],
    ['Make it stronger', 'Put several emitters in one spot, such as five, so the effect looks fuller.'],
    ['Keep in mind', 'Play with the colors, speed and direction. If you’re stuck, a VFX plugin or a YouTube tutorial can help.'],
  ] },
  ui: { label: 'UI', hint: 'Menus and buttons for your game', intro: 'UI is everything players see on their screen, like menus and buttons. You can make it in Roblox Studio or in a design app.', parts: [
    ['What you’ll use in Studio', steps('**ScreenGui** holds your UI', '**TextButton** and **ImageLabel** are buttons and pictures', '**UIGradient**, **UIStroke**, **UICorner** and **UIShadow** make it look good')],
    ['Start simple', 'You begin with a plain white rectangle. Change its color and transparency, then try gradients, outlines, round corners and shadows.'],
    ['Going further', 'Many experienced designers use **Photoshop**, **Figma** or **Canva**, because you can do more with shines and shadows there. Figma and Canva have free versions.'],
    ['Keep in mind', 'Quality beats quantity. Finish one ScreenGui before you start another.'],
  ] },
  sound: { label: 'Sound', hint: 'Tempo, octaves, chords and scales', intro: 'You make music in apps like **BandLab**, **FL Studio**, **Soundtrap** or **Splice**. They all work differently, so learn a little music theory first.', parts: [
    ['Words to know', steps('**Tempo**: how fast the music is, in beats per minute (BPM)', '**Octave**: the distance from a note to the next higher or lower one with the same name', '**Chord**: several notes played together', '**Scale**: notes that go up or down step by step')],
    ['The notes', 'They’re called **A, B, C, D, E, F** and **G**. The black piano keys are the sharps and flats in between. Low notes can sound dark, and high ones bright.'],
    ['Put it together', 'Pick a scale, then use its notes to make chords that sound good after each other. That’s your first progression.'],
    ['Keep in mind', 'Start from an idea in your head. If it doesn’t sound right, try effects like reverb or distortion. Don’t make it too loud, so you don’t hurt anyone’s ears.'],
  ] },
  art: { label: 'Art', hint: '2D drawing and 3D graphics', intro: '2D and 3D art have a lot in common. For both, practice matters more than the app you pick.', parts: [
    ['2D art', steps('Try different brushes, with sharp and soft tips', 'Learn the scale, rotate and lasso tools', 'Cut out what you don’t need', 'Draw on paper too, because it helps')],
    ['3D graphics', 'Learn **Blender** or **Roblox Studio**, and use lighting to make your picture stand out. Plugins and Blender’s modifiers can make it easier.'],
    ['Before you spend money', 'You don’t need a paid app to start. If you want to spend something, a class or course will teach you more.'],
    ['Keep in mind', 'You don’t have to be good right away. Be patient, take your time and keep trying things.'],
  ] },
};
