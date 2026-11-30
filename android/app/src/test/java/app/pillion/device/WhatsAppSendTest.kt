package app.pillion.device

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class WhatsAppSendTest {
    @Test
    fun verifiesOnlyCompletePhoneLabels() {
        assertEquals("919100000001", displayedNumber("+91 91000 00001"))
        assertEquals("919100000001", displayedNumber("91000-00001"))
        assertNull(displayedNumber("Customer +91 91000 00001"))
        assertNull(displayedNumber("91000 000"))
        assertNull(displayedNumber("Maya Sen"))
    }
}
