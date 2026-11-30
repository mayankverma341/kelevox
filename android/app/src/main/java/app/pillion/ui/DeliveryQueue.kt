package app.pillion.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import app.pillion.data.Order
import app.pillion.R
import app.pillion.ui.components.PillionCard
import app.pillion.ui.theme.Pillion

@Composable
internal fun DeliveryQueueCard(
    orders: List<Order>,
    demoPending: Boolean,
    active: Order,
    destination: String?,
    status: String,
    addDelivery: () -> Unit,
    selectDelivery: (String) -> Unit,
    moveDelivery: (String, Int) -> Unit,
    removeDelivery: (String) -> Unit,
    startDirections: () -> Unit,
    stopDirections: () -> Unit,
    openMaps: () -> Unit,
) {
    var expanded by rememberSaveable { mutableStateOf(false) }
    val colors = Pillion.colors
    PillionCard {
        Row(
            Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Column(Modifier.weight(1f)) {
                Text("Delivery queue", style = MaterialTheme.typography.titleMedium, color = colors.ink)
                val pending = orders.size + if (demoPending) 1 else 0
                Text("$pending pending", style = MaterialTheme.typography.bodyMedium, color = colors.inkSecondary)
            }
            TextButton(onClick = { expanded = !expanded }) { Text(if (expanded) "Hide queue" else "Open queue") }
        }
        if (expanded) {
            if (demoPending) Text("Demo delivery · Laxmi Nagar", color = colors.ink)
            orders.forEachIndexed { index, order ->
                Column(Modifier.fillMaxWidth()) {
                    Text(
                        (index + 1).toString() + ". " + order.customerName,
                        style = MaterialTheme.typography.titleSmall,
                        color = colors.ink,
                    )
                    Text(order.dropArea.ifBlank { order.dropAddress }, color = colors.inkSecondary)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                        TextButton(
                            enabled = order.queueId != active.queueId,
                            onClick = { selectDelivery(order.queueId) },
                        ) { Text(if (order.queueId == active.queueId) "Current" else "Select") }
                        TextButton(
                            enabled = index > 0,
                            onClick = { moveDelivery(order.queueId, -1) },
                            modifier = Modifier.semantics { contentDescription = "Move " + order.customerName + " up" },
                        ) { Text("Up") }
                        TextButton(
                            enabled = index < orders.lastIndex,
                            onClick = { moveDelivery(order.queueId, 1) },
                            modifier = Modifier.semantics { contentDescription = "Move " + order.customerName + " down" },
                        ) { Text("Down") }
                        TextButton(
                            onClick = { removeDelivery(order.queueId) },
                            modifier = Modifier.semantics { contentDescription = "Remove " + order.customerName },
                        ) { Text("Remove") }
                    }
                }
            }
            TextButton(onClick = addDelivery) { Text("Add delivery") }
        }
        if (destination != null) {
            Text("Directions to $destination", color = colors.ink, style = MaterialTheme.typography.bodyMedium)
            TextButton(onClick = stopDirections) { Text("Stop navigation") }
        } else {
            TextButton(onClick = startDirections, enabled = !status.endsWith("…")) { Text("Directions") }
        }
        if (status.isNotBlank()) Text(status, color = colors.inkSecondary, style = MaterialTheme.typography.bodySmall)
        if (destination == null && status.isNotBlank() && !status.endsWith("…") && active.dropAddress.isNotBlank()) {
            TextButton(onClick = openMaps) { Text(stringResource(R.string.open_google_maps)) }
        }
    }
}
