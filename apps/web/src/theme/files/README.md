# The fonts in this folder

`../fonts.ts` uses all of them. They are parts of fonts under the [SIL Open Font License 1.1](https://openfontlicense.org), which also covers what is here.

## anek-deva.woff2 and anek-latin.woff2

[Anek Devanagari](https://github.com/EkType/Anek), Copyright 2021 The Anek Project Authors. Google Fonts serves it as one file of 252 KB for Hindi and another of 45 KB for Latin letters. These are 153 KB and 20 KB, because they keep only what this site writes:

- **Weights** from regular (400) to bold (700), drawn from those two. At 400 and 700 the letters are the same as the original's. In between, the original has a third drawing at 500 and this one does not: there most letters differ by less than a hundredth of the font's size, and a few joined ones by up to a twelfth.
- **Hindi letters**: every syllable with up to three consonants in a row, with every vowel sign. All 163,664 tried came out as the same shapes in the same order as the original's.
- **Latin letters**: the ones on an Indian keyboard and the site's punctuation, for "VoxSol" and numbers inside a Hindi heading.

`make-anek.py` makes both from the two files Google Fonts serves (`next build` leaves copies in `.next/static/media`):

```sh
python3 make-anek.py <devanagari.woff2> <latin.woff2>
```

## rupee.woff2

The rupee sign (U+20B9) out of [Inter](https://github.com/rsms/inter), Copyright 2016 The Inter Project Authors, in every weight, and nothing else. It stands in front of the other fonts, so a page with a price on it does not fetch Inter's 83 KB of extra letters for one sign.

Made with fontTools from the file `next/font` serves for Inter's `latin-ext` range:

```sh
pyftsubset inter-latin-ext.woff2 --unicodes=U+20B9 --flavor=woff2 \
  --layout-features='' --no-hinting --name-IDs=0,1,2,13,14 --output-file=rupee.woff2
```
