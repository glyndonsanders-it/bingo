'use strict';
// Word packs for Word Heist. Our own lists of everyday words: short, concrete, family-friendly,
// and chosen so most of them can be read more than one way.
const everyday = `
anchor apple arrow attic avocado axe backpack badge bakery balloon bamboo banana band bank bark barrel basket bat battery beach
beam bean bear bed bee bell belt bench berry bike bill bird blanket blade block board boat bolt bone book boot bottle bow bowl
box branch bread brick bridge broom brush bubble bucket bug bulb bull bus butter button cabin cable cake camera camp candle cane
cannon canoe cap captain car card carpet carrot cart castle cat cave chain chair chalk channel charge check cheese chest chicken
chip circle city clay cliff clock cloud club coach coal coat code coin comb comet cone cook copper coral corn court cover cow crab
crane crash crown crystal cup curtain cycle dance dart deck desert diamond dice dinner dish doctor dog doll dolphin door dragon
drain dream dress drill drop drum duck dust eagle ear earth egg elbow engine eye fair fan farm feather fence field file film fire
fish flag flash flight float floor flower flute fog fork fountain fox frame frog frost fruit game garden gas gate gear ghost giant
gift glass glove glue goat gold golf grape grass grid guard guitar gum hammer hand harbor hat hawk head heart helmet hill hole
honey hook horn horse hose hotel house ice iron island jacket jam jar jelly jet jewel jungle key kick king kite kitchen knife knot
ladder lake lamp lane laser lawn leaf lemon letter lid light line link lion lock log mail map marble mask match maze medal milk
mine mint mirror model mole money monkey moon mouse mouth mud mug nail needle nest net night note nurse nut oak ocean office oil
onion orange organ oven owl pad paint palm pan paper park party pass pasta paw peach pear pen pencil penguin pepper piano pie pig
pilot pin pipe pirate pitch pizza plane plant plate player plug pocket point pole pool pop port post pot powder press prince pump
pupil puzzle queen rabbit race radio rail rain ring river road robot rock rocket roll roof root rope rose ruler sail salt sand
satellite saw scale school scissors score screen seal seed shadow shark sheep shell ship shoe shop shot sink skate ski sky slide
slip snake snow soap sock soda space spider spike spoon spring square stamp star station steam stick stone storm straw string
suit sun swing sword table tail tank tape target taxi tea teacher temple tent ticket tie tiger tire toast tooth torch tower track
train trap tree truck trunk tube tunnel turtle umbrella valley van vase violin volcano wagon wall watch water wave web whale wheel
whip whistle wind window wing wire witch wolf wood worm yard yo-yo zebra zoo`;
const party = `
birthday cake candle confetti costume dance disco drum guitar karaoke magic mask microphone party piñata popcorn present ribbon
singer stage ticket trophy balloon banner camera dj encore fireworks glitter invite jukebox laughter limo lottery mascot medal
parade photo prize quiz raffle red-carpet sparkler speaker spotlight streamer toast tuxedo vip waltz wish game card dice puzzle
riddle joke clown circus juggler acrobat carousel ferris-wheel arcade bowling skate pool beach picnic barbecue campfire tent
lantern lights neon mirror-ball snack chips soda punch cupcake donut pizza taco burger noodle sushi ice-cream sundae cookie
chocolate candy gum lollipop jelly pancake waffle coffee tea juice smoothie lemonade milkshake`;
const uniq = (s) => [...new Set(s.trim().split(/\s+/).map((w) => w.toLowerCase()))];
const PACKS = {
  everyday: { label: 'Everyday', words: uniq(everyday) },
  party: { label: 'Party night', words: uniq(party) },
  mix: { label: 'Mix of both', words: uniq(everyday + ' ' + party) },
};
module.exports = { PACKS };
