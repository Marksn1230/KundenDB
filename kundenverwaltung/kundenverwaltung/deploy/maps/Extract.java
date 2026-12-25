import com.carrotsearch.hppc.LongHashSet;
import com.carrotsearch.hppc.LongLongHashMap;
import com.graphhopper.reader.*;
import com.graphhopper.reader.osm.OSMInputFile;
import com.graphhopper.reader.osm.SkipOptions;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.zip.GZIPOutputStream;

/** Merge overlapping OSM France snapshots by (type,id). Retain road topology, access tags,
 * barriers and turn restrictions. House coordinates live in a separate searchable index. */
public final class Extract {
    static final String[] REGIONS = {"wien", "niederosterreich", "burgenland"};
    static final Set<String> PLACES = Set.of("city","town","village","suburb","quarter","hamlet");
    // Reserve room for the regional road IDs once. Growing past 6.29M entries
    // previously needed both the 64 and 128 MiB buffers at the same time.
    final LongHashSet roadNodes = new LongHashSet(8_000_000);
    final LongLongHashMap houseNodes = new LongLongHashMap();
    final BufferedWriter xml, addresses;
    int roads, houses;

    Extract(BufferedWriter xml, BufferedWriter addresses) {
        this.xml = xml;
        this.addresses = addresses;
    }

    static boolean road(ReaderWay w) {
        return w.hasTag("highway") || w.hasTag("route", "ferry", "shuttle_train");
    }
    static String street(ReaderElement e) {
        return e.getTag("addr:street", e.getTag("addr:place", ""));
    }
    static boolean house(ReaderElement e) {
        return e.hasTag("addr:housenumber") && !street(e).isBlank();
    }
    void collect(ReaderWay w) {
        var ids = w.getNodes();
        if (ids.size() == 0) return;
        if (road(w)) for (int i=0; i<ids.size(); i++) roadNodes.add(ids.get(i));
        // A vertex near the building entrance is sufficient for snapping to the street.
        if (house(w)) houseNodes.put(ids.get(0),0);
    }
    static String escape(String text) {
        return text.replace("&","&amp;").replace("<","&lt;").replace("\"","&quot;");
    }
    void tags(ReaderElement e, String type) throws IOException {
        for (var tag : e.getTags().entrySet()) {
            String key = tag.getKey();
            if (key.startsWith("addr:") || key.startsWith("name:")) continue;
            xml.write("<tag k=\""+escape(key)+"\" v=\""+escape(tag.getValue().toString())+"\"/>");
        }
        xml.write("</"+type+">\n");
    }
    void index(ReaderElement e, double lat, double lon, String region) throws IOException {
        if (lat<46 || lat>50 || lon<14 || lon>18) return;
        boolean address = house(e);
        String place = e.getTag("place","");
        boolean label = PLACES.contains(place);
        if (!address && !(label || e.hasTag("railway","station"))) return;
        String name = address ? street(e) : e.getTag("name","");
        if (name.isBlank()) return;
        String[] parts = {name, address ? e.getTag("addr:housenumber","") : "",
            e.getTag("addr:postcode",""), e.getTag("addr:city",""), region, address ? "" : label ? place : "station"};
        for (var s : parts) {
            addresses.write(s.replace('\t',' ').replace('\n',' ').replace('\r',' '));
            addresses.write('\t');
        }
        addresses.write(Math.round(lat * 1e6)+"\t"+Math.round(lon * 1e6)+"\n");
        if (address) houses++;
    }
    void emit(ReaderElement e, String region) throws IOException {
        if (e instanceof ReaderNode n) {
            if (houseNodes.containsKey(n.getId())) houseNodes.put(n.getId(),
                (Math.round(n.getLat()*1e7)<<32) | Math.round(n.getLon()*1e7));
            index(n,n.getLat(),n.getLon(),region);
            if (!roadNodes.contains(n.getId())) return;
            xml.write("<node id=\""+n.getId()+"\" lat=\""+n.getLat()+"\" lon=\""+n.getLon()+"\"");
            if (n.getTags().isEmpty()) xml.write("/>\n");
            else { xml.write(">"); tags(n,"node"); }
        } else if (e instanceof ReaderWay w) {
            var ids = w.getNodes();
            if (ids.size()==0) return;
            if (house(w)) {
                long xy = houseNodes.get(ids.get(0));
                if (xy!=0) index(w,(xy>>>32)/1e7,(xy&0xffffffffL)/1e7,region);
            }
            if (!road(w)) return;
            xml.write("<way id=\""+w.getId()+"\">");
            for (int i=0; i<ids.size(); i++) xml.write("<nd ref=\""+ids.get(i)+"\"/>");
            tags(w,"way");
            roads++;
        } else if (e instanceof ReaderRelation rel && rel.hasTag("type","restriction","route")) {
            xml.write("<relation id=\""+rel.getId()+"\">");
            for (var m : rel.getMembers())
                xml.write("<member type=\""+m.getType().name().toLowerCase(Locale.ROOT)+"\" ref=\""+m.getRef()+"\" role=\""+escape(m.getRole())+"\"/>");
            tags(rel,"relation");
        }
    }

    static int kind(ReaderElement e) {
        return e instanceof ReaderNode ? 0 : e instanceof ReaderWay ? 1 : 2;
    }
    static ReaderElement next(OSMInputFile file) throws Exception {
        ReaderElement e = file.getNext();
        while (e!=null && !(e instanceof ReaderNode || e instanceof ReaderWay || e instanceof ReaderRelation)) e=file.getNext();
        return e;
    }
    void process(Path dir, boolean first) throws Exception {
        var files = new OSMInputFile[REGIONS.length];
        var heads = new ReaderElement[files.length];
        int[] counts = new int[files.length];
        var order = Comparator.comparingInt(Extract::kind).thenComparingLong(ReaderElement::getId);
        try {
            for (int i=0;i<files.length;i++) {
                files[i] = new OSMInputFile(dir.resolve(REGIONS[i]+".osm.pbf").toFile())
                    .setWorkerThreads(1).setSkipOptions(new SkipOptions(first,false,first)).open();
                heads[i]=next(files[i]);
            }
            ReaderElement last=null;
            while (true) {
                int i=-1;
                for (int j=0;j<heads.length;j++) if (heads[j]!=null && (i<0 || order.compare(heads[j],heads[i])<0)) i=j;
                if (i<0) break;
                ReaderElement e=heads[i];
                if (last!=null && order.compare(e,last)<0) throw new IOException("Unsorted extract");
                if (last==null || order.compare(e,last)>0) {
                    if (first) { if (e instanceof ReaderWay w) collect(w); }
                    else emit(e,REGIONS[i]);
                }
                if (e instanceof ReaderWay) counts[i]++;
                last=e;
                heads[i]=next(files[i]);
            }
            for (int n : counts) if (n<10000) throw new IOException("Incomplete extract");
        } finally {
            for (OSMInputFile f:files) if (f!=null) f.close();
        }
    }
    public static void main(String[] args) throws Exception {
        Path dir=Path.of(args[0]);
        try (var xml = new BufferedWriter(new OutputStreamWriter(new GZIPOutputStream(
                 Files.newOutputStream(dir.resolve("east.osm.gz")),65536),StandardCharsets.UTF_8));
             var rows = Files.newBufferedWriter(dir.resolve("addresses.tsv"))) {
            var job = new Extract(xml, rows);
            job.process(dir,true);
            xml.write("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<osm version=\"0.6\" generator=\"Kundenraum\">\n");
            job.process(dir,false);
            xml.write("</osm>\n");
            if (job.roads<100000 || job.houses<100000) throw new IOException("Incomplete road or house data");
            System.err.println(job.roads+" roads, "+job.houses+" addresses");
        }
    }
}
