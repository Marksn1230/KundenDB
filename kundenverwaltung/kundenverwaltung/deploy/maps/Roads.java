import com.graphhopper.*;
import com.graphhopper.config.*;
import com.graphhopper.util.*;
import java.nio.file.*;
import java.util.List;

/** Single car profile shared by the offline builder and the read-only router. */
final class Roads {
    static GraphHopper graph(Path dir) {
        var car = new Profile("car").setCustomModel(GHUtility.loadCustomModelFromJar("car.json"))
            .setTurnCostsConfig(TurnCostsConfig.car());
        var conf = new GraphHopperConfig()
            .putObject("graph.location",dir.resolve("roads").toString())
            .putObject("datareader.file",dir.resolve("east.osm.gz").toString())
            .putObject("graph.dataaccess.default_type","MMAP")
            .putObject("graph.encoded_values","car_access,car_average_speed,road_access,road_class")
            .putObject("import.osm.ignored_highways","footway,path,cycleway,steps,bridleway,platform,corridor")
            .setProfiles(List.of(car))
            .setCHProfiles(List.of(new CHProfile("car")));
        return new GraphHopper().init(conf);
    }
    public static void main(String[] args) {
        graph(Path.of(args[0])).importAndClose();
    }
}
