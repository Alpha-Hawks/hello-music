package com.music.bitchord.ui.theme

import android.content.Context
import android.graphics.Paint
import android.graphics.Typeface
import androidx.core.content.res.ResourcesCompat
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.em
import com.music.bitchord.R

/**
 * The app's name as it is lettered: lowercase, in a flowing monoline script.
 * A no-break space, so a heading never splits it across lines.
 */
const val WORDMARK = "hello music"

/** Sacramento (SIL Open Font License), the script the web app's wordmark uses too. */
val HelloScript = FontFamily(Font(R.font.sacramento_regular, FontWeight.Normal))

/**
 * The script's x-height is about half a sans face's, so at the same size it
 * reads small next to the words around it; this scale brings it level.
 */
private val WORDMARK_SCALE = 1.45f.em

private val brandName = Regex("""hello\s*music|BitChord""", RegexOption.IGNORE_CASE)

/**
 * A Paint for drawing [WORDMARK] on a share card or poster canvas. [size] is
 * the size of the sans text it sits beside; the script is scaled up to match.
 */
fun wordmarkPaint(context: Context, size: Float, color: Int): Paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    typeface = runCatching { ResourcesCompat.getFont(context, R.font.sacramento_regular) }.getOrNull() ?: Typeface.DEFAULT
    textSize = size * 1.45f
    // Sacramento is a hairline; thickened, it holds its own beside bold sans.
    isFakeBoldText = true
    this.color = color
}

/**
 * [text] with every mention of the app's name set as the wordmark: lowercase,
 * in [HelloScript], scaled to sit level with the text around it. Sentences in
 * strings.xml name the app plainly ("Hello Music"); this is for headings.
 */
fun withWordmark(text: String, ownLine: Boolean = false): AnnotatedString = buildAnnotatedString {
    var at = 0
    for (match in brandName.findAll(text)) {
        // ownLine: the space before the name becomes a line break.
        val before = text.substring(at, match.range.first)
        append(if (ownLine && before.isNotBlank()) before.trimEnd() + "\n" else before)
        // Bold on a regular-only family: Android synthesises the weight, thickening the hairline script.
        withStyle(SpanStyle(fontFamily = HelloScript, fontWeight = FontWeight.Bold, fontSize = WORDMARK_SCALE, letterSpacing = 0.em)) {
            append(WORDMARK)
        }
        at = match.range.last + 1
    }
    append(text, at, text.length)
}
