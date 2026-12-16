// Single side-effect import that registers every built-in plugin. Import this
// once (instruments.ts does) before any registry lookup. Third parties add their
// own register* calls in their modules and import them here.
import './instruments';
import './effects';